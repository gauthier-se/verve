package app

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/auth"
	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/config"
	"github.com/gauthier-se/verve/internal/deletion"
	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/ingest/applexml"
	"github.com/gauthier-se/verve/internal/ingest/healthautoexport"
	"github.com/gauthier-se/verve/internal/ingest/native"
	"github.com/gauthier-se/verve/internal/jobs"
	"github.com/gauthier-se/verve/internal/store"
	"github.com/gauthier-se/verve/internal/store/sqlite"
)

// jobsTest holds a store on a migrated database, an inbox and uploads in temporary directories, and a
// worker with the job kinds and the recurring jobs of the server, all on one fake clock.
type jobsTest struct {
	store      store.Store
	clock      *clock.Fake
	inboxDir   string
	uploadsDir string
	worker     *jobs.Worker
	schedules  []jobs.Schedule
}

func newJobsTest(t *testing.T) jobsTest {
	t.Helper()

	db, err := sqlite.Open(t.Context(), filepath.Join(t.TempDir(), dbFile))
	require.NoError(t, err)

	_, err = sqlite.Migrate(t.Context(), db, sqlite.MigrateOptions{})
	require.NoError(t, err)

	clk := clock.NewFake(time.Date(2026, 11, 10, 9, 0, 0, 0, time.UTC))
	st := sqlite.New(db, clk)

	t.Cleanup(func() { require.NoError(t, st.Close(context.Background())) })

	shipped, err := catalog.Shipped()
	require.NoError(t, err)
	require.NoError(t, st.MetricTypes().Sync(t.Context(), shipped))

	inboxDir, uploadsDir := t.TempDir(), t.TempDir()

	ing, err := newIngestion(st, shipped, inboxDir, uploadsDir, clk, 0)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, ing.Close()) })

	registry := jobs.NewRegistry()
	schedules := registerJobs(registry, st, clk, config.Config{}, ing)

	return jobsTest{
		store:      st,
		clock:      clk,
		inboxDir:   inboxDir,
		uploadsDir: uploadsDir,
		worker:     jobs.NewWorker(st, registry, clk, slog.New(slog.DiscardHandler), jobs.Options{}),
		schedules:  schedules,
	}
}

// mustCreateUser stores an active member named username with status.
func (jt jobsTest) mustCreateUser(t *testing.T, username string, status store.UserStatus) store.User {
	t.Helper()

	user, err := jt.store.Users().Create(t.Context(), store.NewUser{Username: username, Role: store.RoleMember})
	require.NoError(t, err)

	if status != store.UserActive {
		user, err = jt.store.Users().SetStatus(t.Context(), user.ID, status)
		require.NoError(t, err)
	}

	return user
}

// runDeletion enqueues the account.delete job of user, runs it once with the worker and returns
// the job as it ended.
func (jt jobsTest) runDeletion(t *testing.T, user store.User) store.Job {
	t.Helper()

	queued, err := jt.store.Jobs().Enqueue(t.Context(), store.NewJob{
		Kind:    auth.KindDeleteAccount,
		Payload: json.RawMessage(fmt.Sprintf(`{"userId":%d}`, user.ID)),
	})
	require.NoError(t, err)

	claimed, err := jt.worker.Tick(t.Context())
	require.NoError(t, err)
	require.True(t, claimed)

	job, err := jt.store.Jobs().Get(t.Context(), queued.ID)
	require.NoError(t, err)

	return job
}

// Given the account.delete job of a user being deleted, then the worker runs it to completion and
// the user is gone.
func TestJobs_AccountDeleteRemovesTheUser(t *testing.T) {
	t.Parallel()

	jt := newJobsTest(t)
	bob := jt.mustCreateUser(t, "bob", store.UserDeleting)

	require.Equal(t, store.JobCompleted, jt.runDeletion(t, bob).Status)

	_, err := jt.store.Users().Get(t.Context(), bob.ID)
	require.ErrorIs(t, err, store.ErrNotFound)
}

// Given the account.delete job of a user who is not being deleted, then it fails at once, without
// a retry, and the user stays.
func TestJobs_AccountDeleteOfAUserNotBeingDeletedFailsAtOnce(t *testing.T) {
	t.Parallel()

	jt := newJobsTest(t)
	bob := jt.mustCreateUser(t, "bob", store.UserActive)

	job := jt.runDeletion(t, bob)
	require.Equal(t, store.JobFailed, job.Status)
	require.Equal(t, int64(1), job.Attempts)

	_, err := jt.store.Users().Get(t.Context(), bob.ID)
	require.NoError(t, err)
}

// Given a running job of the user being deleted, then the account.delete job goes back to queued
// for a retry, and the user stays until it runs again.
func TestJobs_AccountDeleteWaitsForTheRunningJobsOfTheUser(t *testing.T) {
	t.Parallel()

	jt := newJobsTest(t)
	bob := jt.mustCreateUser(t, "bob", store.UserDeleting)

	_, err := jt.store.Jobs().Enqueue(t.Context(), store.NewJob{Kind: "test.import", Payload: json.RawMessage(`{}`), UserID: bob.ID})
	require.NoError(t, err)

	_, _, err = jt.store.Jobs().Claim(t.Context(), time.Minute)
	require.NoError(t, err)

	job := jt.runDeletion(t, bob)
	require.Equal(t, store.JobQueued, job.Status)
	require.Equal(t, int64(1), job.Attempts)

	_, err = jt.store.Users().Get(t.Context(), bob.ID)
	require.NoError(t, err)
}

// Given the recurring jobs of the server, then cleanup.inbox runs every day, and its job removes
// the files of the inbox that no import needs once they are older than one hour.
func TestJobs_CleanupInboxRunsDailyAndRemovesOldFilesWithoutImport(t *testing.T) {
	t.Parallel()

	jt := newJobsTest(t)

	var schedule jobs.Schedule

	for _, s := range jt.schedules {
		if s.Name == "cleanup.inbox" {
			schedule = s
		}
	}

	require.Equal(t, "cleanup.inbox", schedule.Kind)
	require.Equal(t, 24*time.Hour, schedule.Every)

	old := filepath.Join(jt.inboxDir, "without-import")
	require.NoError(t, os.WriteFile(old, []byte(`{}`), 0o600))

	modified := jt.clock.Now().Add(-2 * time.Hour)
	require.NoError(t, os.Chtimes(old, modified, modified))

	_, err := jt.store.Jobs().Enqueue(t.Context(), store.NewJob{Kind: schedule.Kind, Payload: schedule.Payload})
	require.NoError(t, err)

	claimed, err := jt.worker.Tick(t.Context())
	require.NoError(t, err)
	require.True(t, claimed)
	require.NoFileExists(t, old)
}

// schedule returns the recurring job of the server named name.
func (jt jobsTest) schedule(t *testing.T, name string) jobs.Schedule {
	t.Helper()

	for _, s := range jt.schedules {
		if s.Name == name {
			return s
		}
	}

	require.Failf(t, "no recurring job", "named %q", name)

	return jobs.Schedule{}
}

// runSchedule enqueues the job of schedule and runs it once with the worker.
func (jt jobsTest) runSchedule(t *testing.T, schedule jobs.Schedule) {
	t.Helper()

	queued, err := jt.store.Jobs().Enqueue(t.Context(), store.NewJob{Kind: schedule.Kind, Payload: schedule.Payload})
	require.NoError(t, err)

	claimed, err := jt.worker.Tick(t.Context())
	require.NoError(t, err)
	require.True(t, claimed)

	job, err := jt.store.Jobs().Get(t.Context(), queued.ID)
	require.NoError(t, err)
	require.Equal(t, store.JobCompleted, job.Status, job.LastError)
}

// writeUploadFile writes the file of an upload named name, last modified age ago, and returns its
// path.
func (jt jobsTest) writeUploadFile(t *testing.T, name string, age time.Duration) string {
	t.Helper()

	path := filepath.Join(jt.uploadsDir, name)
	require.NoError(t, os.WriteFile(path, []byte("PK\x03\x04"), 0o600))

	modified := jt.clock.Now().Add(-age)
	require.NoError(t, os.Chtimes(path, modified, modified))

	return path
}

// mustCreateUpload stores an upload of user named id, which expires at expires.
func (jt jobsTest) mustCreateUpload(t *testing.T, user store.User, id string, expires time.Time) {
	t.Helper()

	_, err := jt.store.Uploads().Create(t.Context(), store.NewUpload{ID: id, UserID: user.ID, Length: 1000, ExpiresAt: expires})
	require.NoError(t, err)
}

// Given the recurring jobs of the server, then cleanup.uploads runs every hour, and its job removes
// the expired uploads with their files, and the files of the uploads directory without upload once
// they are older than one hour.
func TestJobs_CleanupUploadsRunsHourlyAndRemovesExpiredUploadsAndOldFilesWithoutUpload(t *testing.T) {
	t.Parallel()

	jt := newJobsTest(t)
	alice := jt.mustCreateUser(t, "alice", store.UserActive)
	now := jt.clock.Now()

	schedule := jt.schedule(t, "cleanup.uploads")
	require.Equal(t, "cleanup.uploads", schedule.Kind)
	require.Equal(t, time.Hour, schedule.Every)

	jt.mustCreateUpload(t, alice, "EXPIRED", now)
	expired := jt.writeUploadFile(t, "EXPIRED", 24*time.Hour)
	jt.mustCreateUpload(t, alice, "ALIVE", now.Add(time.Millisecond))
	alive := jt.writeUploadFile(t, "ALIVE", 23*time.Hour)
	orphan := jt.writeUploadFile(t, "ORPHAN", time.Hour)
	recent := jt.writeUploadFile(t, "RECENT", time.Hour-time.Second)

	jt.runSchedule(t, schedule)

	require.NoFileExists(t, expired)
	require.FileExists(t, alive)
	require.NoFileExists(t, orphan)
	require.FileExists(t, recent, "a file younger than one hour may still get its upload")

	ids, err := jt.store.Uploads().IDs(t.Context())
	require.NoError(t, err)
	require.Equal(t, []string{"ALIVE"}, ids)
}

// Given a deleted account, then its uploads are gone, and their files are removed by the next
// cleanup.uploads.
func TestJobs_CleanupUploadsRemovesTheFilesOfADeletedAccount(t *testing.T) {
	t.Parallel()

	jt := newJobsTest(t)
	bob := jt.mustCreateUser(t, "bob", store.UserDeleting)
	jt.mustCreateUpload(t, bob, "OF-BOB", jt.clock.Now().Add(23*time.Hour))
	file := jt.writeUploadFile(t, "OF-BOB", time.Hour)

	require.Equal(t, store.JobCompleted, jt.runDeletion(t, bob).Status)

	ids, err := jt.store.Uploads().IDs(t.Context())
	require.NoError(t, err)
	require.Empty(t, ids)

	jt.runSchedule(t, jt.schedule(t, "cleanup.uploads"))
	require.NoFileExists(t, file)
}

// Given a native push in the inbox, then the import.native job of the server processes it to
// completion.
func TestJobs_ImportNativeCompletesAPush(t *testing.T) {
	t.Parallel()

	jt := newJobsTest(t)
	ctx := t.Context()
	alice := jt.mustCreateUser(t, "alice", store.UserActive)

	name := "0f6c2d8e4b1a9f3c7e5d2b8a6c4e1f09"
	require.NoError(t, os.WriteFile(filepath.Join(jt.inboxDir, name),
		[]byte(`{"format":"verve.ingest.v1","client":{"name":"Verve for iOS","version":"1.0.0"}}`), 0o600))

	imp, err := jt.store.Imports().Create(ctx, store.NewImport{UserID: alice.ID, Origin: store.OriginNative, InboxFile: name})
	require.NoError(t, err)

	job, err := native.Job(alice.ID, imp.ID)
	require.NoError(t, err)

	_, err = jt.store.Jobs().Enqueue(ctx, job)
	require.NoError(t, err)

	claimed, err := jt.worker.Tick(ctx)
	require.NoError(t, err)
	require.True(t, claimed)

	got, err := jt.store.Imports().Get(ctx, alice.ID, imp.ID)
	require.NoError(t, err)
	require.Equal(t, store.ImportCompleted, got.Status)
	require.NoFileExists(t, filepath.Join(jt.inboxDir, name))
}

// Given a native push of a sample, when the jobs of the server run, then the import.native job
// records its range and queues the aggregate.recompute job, which computes its aggregates.
func TestJobs_ImportNativeQueuesTheRecomputationOfTheAggregates(t *testing.T) {
	t.Parallel()

	jt := newJobsTest(t)
	ctx := t.Context()
	alice := jt.mustCreateUser(t, "alice", store.UserActive)

	name := "6b1e0c9d4f2a8e7c3b5d1a9f0e8c6b42"
	require.NoError(t, os.WriteFile(filepath.Join(jt.inboxDir, name), []byte(`{
		"format": "verve.ingest.v1",
		"client": {"name": "Verve for iOS", "version": "1.0.0"},
		"samples": [{"uuid": "2C7B5E1A-9D3F-4B6C-8E0A-1F2D3C4B5A69", "type": "HKQuantityTypeIdentifierStepCount",
		             "start": "2026-11-10T08:00:00+01:00", "end": "2026-11-10T08:10:00+01:00", "value": 1240, "unit": "count",
		             "source": {"name": "Apple Watch", "device": {"model": "Watch"}}}]
	}`), 0o600))

	imp, err := jt.store.Imports().Create(ctx, store.NewImport{UserID: alice.ID, Origin: store.OriginNative, InboxFile: name})
	require.NoError(t, err)

	job, err := native.Job(alice.ID, imp.ID)
	require.NoError(t, err)

	_, err = jt.store.Jobs().Enqueue(ctx, job)
	require.NoError(t, err)

	for range 2 {
		claimed, err := jt.worker.Tick(ctx)
		require.NoError(t, err)
		require.True(t, claimed)
	}

	steps, err := jt.store.MetricTypes().GetByKey(ctx, "step_count")
	require.NoError(t, err)

	days, err := jt.store.Aggregates().ListDaily(ctx, alice.ID, steps.ID, time.Unix(0, 0), time.Date(2100, 1, 1, 0, 0, 0, 0, time.UTC))
	require.NoError(t, err)
	require.Len(t, days, 1)
	require.Equal(t, time.Date(2026, 11, 10, 0, 0, 0, 0, time.UTC), days[0].Start)
	require.InDelta(t, 1240, days[0].Sum, 0)
}

// Given a sample of a source merged into another, when the jobs of the server run, then the
// sources.merge job moves the sample to the target and replaces the merged source by an alias.
func TestJobs_MergeSourcesMovesTheRecordsToTheTarget(t *testing.T) {
	t.Parallel()

	jt := newJobsTest(t)
	ctx := t.Context()
	alice := jt.mustCreateUser(t, "alice", store.UserActive)

	at := time.Date(2026, 11, 10, 8, 0, 0, 0, time.UTC)

	old, err := jt.store.Sources().Resolve(ctx, alice.ID, store.SourceInfo{Name: "Ancienne montre", DeviceModel: "Watch"}, store.SourceWatch, at)
	require.NoError(t, err)

	target, err := jt.store.Sources().Resolve(ctx, alice.ID, store.SourceInfo{Name: "Montre", DeviceModel: "Watch"}, store.SourceWatch, at)
	require.NoError(t, err)

	steps, err := jt.store.MetricTypes().GetByKey(ctx, "step_count")
	require.NoError(t, err)

	_, err = jt.store.Samples().Upsert(ctx, alice.ID, []store.NewSample{{
		Sample: store.Sample{
			TypeID: steps.ID, SourceID: old.ID, Start: at, End: at.Add(10 * time.Minute), Value: 1240,
			Origin: store.OriginXML, UUID: "2C7B5E1A-9D3F-4B6C-8E0A-1F2D3C4B5A69", NaturalKey: []byte("steps"),
		},
		OnConflict: store.ConflictUpdateIfChanged,
	}})
	require.NoError(t, err)

	require.NoError(t, ingest.StartMerge(ctx, jt.store, nil, alice.ID, target.ID, []int64{old.ID}))

	claimed, err := jt.worker.Tick(ctx)
	require.NoError(t, err)
	require.True(t, claimed)

	sources, err := jt.store.Sources().List(ctx, alice.ID)
	require.NoError(t, err)
	require.Len(t, sources, 1)
	require.Equal(t, target.ID, sources[0].ID)

	counts, err := jt.store.Sources().SampleCounts(ctx, alice.ID)
	require.NoError(t, err)
	require.Equal(t, map[int64]int64{target.ID: 1}, counts)
}

// Given a native push and then an XML upload of one user, then the server runs the import.xml job,
// whose serial key is import:<user id>: it waits while the native import runs, and completes the
// XML import once the native one ended.
func TestJobs_ImportXMLWaitsForTheOtherImportsOfTheUser(t *testing.T) {
	t.Parallel()

	jt := newJobsTest(t)
	ctx := t.Context()
	alice := jt.mustCreateUser(t, "alice", store.UserActive)

	enqueue := func(name, payload string, origin store.Origin, job func(importID int64) (store.NewJob, error)) (store.Import, store.Job) {
		require.NoError(t, os.WriteFile(filepath.Join(jt.inboxDir, name), []byte(payload), 0o600))

		imp, err := jt.store.Imports().Create(ctx, store.NewImport{UserID: alice.ID, Origin: origin, InboxFile: name})
		require.NoError(t, err)

		newJob, err := job(imp.ID)
		require.NoError(t, err)

		queued, err := jt.store.Jobs().Enqueue(ctx, newJob)
		require.NoError(t, err)

		return imp, queued
	}

	nativeImp, nativeJob := enqueue("2a7c4e9b1d3f5a8c0e2b4d6f8a1c3e5b",
		`{"format":"verve.ingest.v1","client":{"name":"Verve for iOS","version":"1.0.0"}}`, store.OriginNative,
		func(id int64) (store.NewJob, error) { return native.Job(alice.ID, id) })

	xmlImp, xmlJob := enqueue("9d1b3f5a7c0e2a4c6e8b0d2f4a6c8e1b", `<?xml version="1.0" encoding="UTF-8"?>
<HealthData locale="en_US">
 <Record type="HKQuantityTypeIdentifierStepCount" sourceName="iPhone" unit="count" creationDate="2026-11-10 08:10:00 +0100" startDate="2026-11-10 08:00:00 +0100" endDate="2026-11-10 08:10:00 +0100" value="1240"/>
</HealthData>
`, store.OriginXML, func(id int64) (store.NewJob, error) { return applexml.Job(alice.ID, id, "") })

	require.Equal(t, applexml.KindImport, xmlJob.Kind)
	require.Equal(t, ingest.SerialKey(alice.ID), xmlJob.SerialKey)
	require.Equal(t, "import:"+strconv.FormatInt(alice.ID, 10), xmlJob.SerialKey)

	// The native import runs in another process, which holds the serial key.
	claimed, _, err := jt.store.Jobs().Claim(ctx, time.Minute)
	require.NoError(t, err)
	require.Equal(t, nativeJob.ID, claimed.ID)

	ran, err := jt.worker.Tick(ctx)
	require.NoError(t, err)
	require.False(t, ran, "the XML import waits for the native one")

	// The process dies: the native job is claimed first once its lease expires.
	jt.clock.Advance(time.Minute + time.Second)

	for range 2 {
		ran, err := jt.worker.Tick(ctx)
		require.NoError(t, err)
		require.True(t, ran)
	}

	for _, imp := range []store.Import{nativeImp, xmlImp} {
		got, err := jt.store.Imports().Get(ctx, alice.ID, imp.ID)
		require.NoError(t, err)
		require.Equal(t, store.ImportCompleted, got.Status, "import %s", imp.Origin)
	}

	got, err := jt.store.Imports().Get(ctx, alice.ID, xmlImp.ID)
	require.NoError(t, err)
	require.Equal(t, store.ImportCounters{Received: 1, Inserted: 1}, got.Report.Total)
	require.NoFileExists(t, filepath.Join(jt.inboxDir, xmlImp.InboxFile))
}

// Given a Health Auto Export push, then the server runs its import.hae job, which completes the
// import and deletes its inbox file.
func TestJobs_RunTheImportOfAHealthAutoExportPush(t *testing.T) {
	t.Parallel()

	jt := newJobsTest(t)
	ctx := t.Context()
	alice := jt.mustCreateUser(t, "alice", store.UserActive)

	const name = "4c6e8a0b2d4f6a8c0e2b4d6f8a0c2e4f"

	require.NoError(t, os.WriteFile(filepath.Join(jt.inboxDir, name),
		[]byte(`{"data":{"stateOfMind":[{"kind":"daily_mood","valence":0.4}]}}`), 0o600))

	imp, err := jt.store.Imports().Create(ctx, store.NewImport{UserID: alice.ID, Origin: store.OriginHAE, InboxFile: name})
	require.NoError(t, err)

	job, err := healthautoexport.Job(alice.ID, imp.ID)
	require.NoError(t, err)

	_, err = jt.store.Jobs().Enqueue(ctx, job)
	require.NoError(t, err)

	ran, err := jt.worker.Tick(ctx)
	require.NoError(t, err)
	require.True(t, ran)

	got, err := jt.store.Imports().Get(ctx, alice.ID, imp.ID)
	require.NoError(t, err)
	require.Equal(t, store.ImportCompleted, got.Status)
	require.Equal(t, store.ImportCounters{Received: 1, Unsupported: 1}, got.Report.Total)
	require.NoFileExists(t, filepath.Join(jt.inboxDir, name))
}

// queueDeletion queues the data.delete job of scope for user, as the deletion endpoints do.
func (jt jobsTest) queueDeletion(t *testing.T, user store.User, scope store.Scope) store.Job {
	t.Helper()

	var job store.Job

	require.NoError(t, jt.store.WithTx(t.Context(), func(ctx context.Context, tx store.Repositories) error {
		var err error

		job, err = deletion.Queue(ctx, tx, nil, user.ID, scope)

		return err
	}))

	return job
}

// Given a native push of a weight, and then a data.delete job of the weight type of the same user,
// then the server runs the job after the import, whose serial key it shares: it waits while the
// import runs, and once the import ended, removes the weight that it stored.
func TestJobs_DataDeleteWaitsForTheImportAndRemovesWhatItStored(t *testing.T) {
	t.Parallel()

	jt := newJobsTest(t)
	ctx := t.Context()
	alice := jt.mustCreateUser(t, "alice", store.UserActive)

	name := "4e2a9c7b1d5f3a8e0c6b2d4f9a1e7c35"
	require.NoError(t, os.WriteFile(filepath.Join(jt.inboxDir, name), []byte(`{
		"format": "verve.ingest.v1",
		"client": {"name": "Verve for iOS", "version": "1.0.0"},
		"samples": [{"uuid": "7D3B2C1A-4E5F-4A6B-9C8D-0E1F2A3B4C5D", "type": "HKQuantityTypeIdentifierBodyMass",
		             "start": "2026-11-10T07:30:00+01:00", "end": "2026-11-10T07:30:00+01:00", "value": 72.4, "unit": "kg",
		             "source": {"name": "MyFitnessPal"}}]
	}`), 0o600))

	imp, err := jt.store.Imports().Create(ctx, store.NewImport{UserID: alice.ID, Origin: store.OriginNative, InboxFile: name})
	require.NoError(t, err)

	importJob, err := native.Job(alice.ID, imp.ID)
	require.NoError(t, err)

	queuedImport, err := jt.store.Jobs().Enqueue(ctx, importJob)
	require.NoError(t, err)

	weight, err := jt.store.MetricTypes().GetByKey(ctx, "body_mass")
	require.NoError(t, err)

	deleteJob := jt.queueDeletion(t, alice, store.Scope{TypeID: weight.ID})
	require.Equal(t, deletion.KindDelete, deleteJob.Kind)
	require.Equal(t, ingest.SerialKey(alice.ID), deleteJob.SerialKey)
	require.Equal(t, alice.ID, deleteJob.UserID)

	// The import runs in another process, which holds the serial key.
	claimed, _, err := jt.store.Jobs().Claim(ctx, time.Minute)
	require.NoError(t, err)
	require.Equal(t, queuedImport.ID, claimed.ID)

	ran, err := jt.worker.Tick(ctx)
	require.NoError(t, err)
	require.False(t, ran, "the deletion waits for the import")

	// The process dies: the import is claimed first once its lease expires.
	jt.clock.Advance(time.Minute + time.Second)

	for {
		ran, err := jt.worker.Tick(ctx)
		require.NoError(t, err)

		if !ran {
			break
		}
	}

	got, err := jt.store.Imports().Get(ctx, alice.ID, imp.ID)
	require.NoError(t, err)
	require.Equal(t, store.ImportCompleted, got.Status)
	require.Equal(t, int64(1), got.Report.Total.Inserted)

	job, err := jt.store.Jobs().Get(ctx, deleteJob.ID)
	require.NoError(t, err)
	require.Equal(t, store.JobCompleted, job.Status, job.LastError)

	stats, err := jt.store.Samples().Stats(ctx, alice.ID)
	require.NoError(t, err)
	require.Empty(t, stats, "the weight that the import stored is removed")
}

// Given a queued data.delete job of a user, when an admin requests the deletion of the account, then
// the job is cancelled with the other jobs of the user.
func TestJobs_DataDeleteIsCancelledByAnAccountDeletion(t *testing.T) {
	t.Parallel()

	jt := newJobsTest(t)
	ctx := t.Context()

	admin, err := jt.store.Users().Create(ctx, store.NewUser{Username: "admin", Role: store.RoleAdmin})
	require.NoError(t, err)

	bob := jt.mustCreateUser(t, "bob", store.UserActive)

	weight, err := jt.store.MetricTypes().GetByKey(ctx, "body_mass")
	require.NoError(t, err)

	queued := jt.queueDeletion(t, bob, store.Scope{TypeID: weight.ID})

	_, err = auth.NewDeletions(auth.Passwords{}, auth.NewSessions(jt.clock), nil).
		DeleteAsAdmin(ctx, jt.store, auth.AdminDeletion{ActorID: admin.ID, UserID: bob.ID, Confirmation: "bob"})
	require.NoError(t, err)

	job, err := jt.store.Jobs().Get(ctx, queued.ID)
	require.NoError(t, err)
	require.Equal(t, store.JobCancelled, job.Status)
}
