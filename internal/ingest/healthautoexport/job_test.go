package healthautoexport_test

import (
	"bytes"
	"context"
	"fmt"
	"iter"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/klauspost/compress/zstd"
	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/ingest/healthautoexport"
	"github.com/gauthier-se/verve/internal/jobs"
	"github.com/gauthier-se/verve/internal/store"
	"github.com/gauthier-se/verve/internal/store/sqlite"
	"github.com/gauthier-se/verve/internal/workouts/route"
)

// jobTime is the current time of the job tests when they start.
var jobTime = time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC)

// jobLease is the lease of the workers of the job tests.
const jobLease = time.Minute

// hookedPipeline is a pipeline that calls before, when set, ahead of handing each record of a run to
// the pipeline, with its index in the run, outside any transaction: with batches of one record,
// before the batch of that record.
type hookedPipeline struct {
	pipeline *ingest.Pipeline

	mu     sync.Mutex
	before func(ctx context.Context, index int) error
}

func (h *hookedPipeline) Run(ctx context.Context, userID, importID int64, records iter.Seq2[ingest.Record, error]) error {
	hooked := func(yield func(ingest.Record, error) bool) {
		index := 0

		for r, err := range records {
			if err == nil {
				if hookErr := h.call(ctx, index); hookErr != nil {
					yield(ingest.Record{}, hookErr)

					return
				}

				index++
			}

			if !yield(r, err) {
				return
			}
		}
	}

	return h.pipeline.Run(ctx, userID, importID, hooked)
}

func (h *hookedPipeline) call(ctx context.Context, index int) error {
	h.mu.Lock()
	before := h.before
	h.mu.Unlock()

	if before == nil {
		return nil
	}

	return before(ctx, index)
}

func (h *hookedPipeline) set(before func(ctx context.Context, index int) error) {
	h.mu.Lock()
	h.before = before
	h.mu.Unlock()
}

// jobEnv is a migrated store with the shipped catalog and a user, an inbox, and a worker that runs
// the import.hae jobs through a pipeline, of batches of one record unless newJobEnvWithBatches sets
// another size, all on one fake clock.
type jobEnv struct {
	store  store.Store
	clk    *clock.Fake
	user   store.User
	inbox  *ingest.Inbox
	dir    string
	worker *jobs.Worker
	hook   *hookedPipeline
}

func newJobEnv(t *testing.T) *jobEnv {
	t.Helper()

	return newJobEnvWithBatches(t, 1)
}

// newJobEnvWithBatches returns a jobEnv whose pipeline writes batches of batchSize records.
func newJobEnvWithBatches(t *testing.T, batchSize int) *jobEnv {
	t.Helper()

	ctx := t.Context()
	clk := clock.NewFake(jobTime)

	db, err := sqlite.Open(ctx, filepath.Join(t.TempDir(), "verve.db"))
	require.NoError(t, err)

	_, err = sqlite.Migrate(ctx, db, sqlite.MigrateOptions{})
	require.NoError(t, err)

	s := sqlite.New(db, clk)
	t.Cleanup(func() { require.NoError(t, s.Close(context.Background())) })

	cat, err := catalog.Shipped()
	require.NoError(t, err)
	require.NoError(t, s.MetricTypes().Sync(ctx, cat))

	activities, err := catalog.ShippedActivities()
	require.NoError(t, err)

	user, err := s.Users().Create(ctx, store.NewUser{Username: "alice", Role: store.RoleMember})
	require.NoError(t, err)

	enc, err := zstd.NewWriter(nil)
	require.NoError(t, err)

	dec, err := zstd.NewReader(nil, zstd.WithDecoderMaxMemory(64<<20))
	require.NoError(t, err)

	t.Cleanup(func() {
		require.NoError(t, enc.Close())
		dec.Close()
	})

	hook := &hookedPipeline{pipeline: ingest.NewPipeline(ingest.Config{
		Store:      s,
		Catalog:    cat,
		Activities: activities,
		Codec:      route.NewCodec(enc, dec),
		BatchSize:  batchSize,
	})}

	dir := t.TempDir()
	inbox := ingest.NewInbox(dir, clk)

	registry := jobs.NewRegistry()
	healthautoexport.Register(registry, healthautoexport.JobDeps{Store: s, Pipeline: hook, Inbox: inbox})

	worker := jobs.NewWorker(s, registry, clk, slog.New(slog.DiscardHandler), jobs.Options{
		Lease:             jobLease,
		HeartbeatInterval: 10 * time.Millisecond,
	})

	return &jobEnv{store: s, clk: clk, user: user, inbox: inbox, dir: dir, worker: worker, hook: hook}
}

// fixture returns the payload of testdata named name.
func fixture(t *testing.T, name string) []byte {
	t.Helper()

	payload, err := os.ReadFile(filepath.Join("testdata", name)) //nolint:gosec // G304: a payload of testdata
	require.NoError(t, err)

	return payload
}

// push does what POST /api/v1/ingest/health-auto-export does: it writes payload to the inbox, and
// creates the import of origin hae with client, and its job, in one transaction. It returns both.
func (e *jobEnv) push(t *testing.T, payload []byte, client map[string]string) (store.Import, store.Job) {
	t.Helper()

	ctx := t.Context()

	name, err := e.inbox.Write(ctx, bytes.NewReader(payload))
	require.NoError(t, err)

	var (
		imp    store.Import
		queued store.Job
	)

	err = e.store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		imp, err = tx.Imports().Create(ctx, store.NewImport{
			UserID: e.user.ID, Origin: store.OriginHAE, Client: client, InboxFile: name,
		})
		if err != nil {
			return err
		}

		job, err := healthautoexport.Job(e.user.ID, imp.ID)
		if err != nil {
			return err
		}

		queued, err = tx.Jobs().Enqueue(ctx, job)

		return err
	})
	require.NoError(t, err)

	return imp, queued
}

// tick runs the oldest due job with ctx, and requires that there was one.
func (e *jobEnv) tick(ctx context.Context, t *testing.T) {
	t.Helper()

	claimed, err := e.worker.Tick(ctx)
	require.NoError(t, err)
	require.True(t, claimed)
}

// requireIdle requires that no job is left to run.
func (e *jobEnv) requireIdle(t *testing.T) {
	t.Helper()

	claimed, err := e.worker.Tick(t.Context())
	require.NoError(t, err)
	require.False(t, claimed, "nothing is left to run")
}

func (e *jobEnv) importOf(t *testing.T, id int64) store.Import {
	t.Helper()

	imp, err := e.store.Imports().Get(t.Context(), e.user.ID, id)
	require.NoError(t, err)

	return imp
}

func (e *jobEnv) jobOf(t *testing.T, id int64) store.Job {
	t.Helper()

	job, err := e.store.Jobs().Get(t.Context(), id)
	require.NoError(t, err)

	return job
}

// requireInboxFile requires that the inbox file of imp exists when want is true, and is gone
// otherwise.
func (e *jobEnv) requireInboxFile(t *testing.T, imp store.Import, want bool) {
	t.Helper()

	require.NotEmpty(t, imp.InboxFile)

	_, err := os.Stat(filepath.Join(e.dir, imp.InboxFile))
	if want {
		require.NoError(t, err, "the inbox file must be kept")
	} else {
		require.ErrorIs(t, err, os.ErrNotExist, "the inbox file must be deleted")
	}
}

// appClient returns the client that the request of a push records, from the headers of the app.
func appClient() map[string]string {
	return map[string]string{
		"name":           "Health Auto Export",
		"automationId":   "0F3C6A2E-1B4D-4E7F-9A08-2C5D7E9F1A3B",
		"automationName": "Verve events",
		"aggregation":    "Default",
		"period":         "Since Last Sync",
		"sessionId":      "7A9B1C3D-5E6F-4071-8293-A4B5C6D7E8F9",
	}
}

// Given a payload with items in ecg, medications and stateOfMind, when its job runs, then each item
// counts as received and unsupported under its identifier, the import completes with the client of
// its request, its inbox file is deleted and the job completes.
func TestImportJob_EcgMedicationsAndStateOfMind_CompletesWithThemUnsupported(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)
	imp, queued := e.push(t, fixture(t, "unsupported.json"), appClient())
	require.Equal(t, store.ImportQueued, imp.Status)

	e.tick(t.Context(), t)

	got := e.importOf(t, imp.ID)
	require.Equal(t, store.ImportCompleted, got.Status)
	require.Equal(t, store.ImportCounters{Received: 5, Unsupported: 5}, got.Report.Total)
	require.Equal(t, map[string]store.ImportCounters{
		electrocardiogram: {Received: 1, Unsupported: 1},
		medicationDose:    {Received: 2, Unsupported: 2},
		stateOfMind:       {Received: 2, Unsupported: 2},
	}, got.Report.Types)
	require.Empty(t, got.Report.Errors)
	require.Equal(t, appClient(), got.Client, "the job keeps the client of the request")
	e.requireInboxFile(t, got, false)

	job := e.jobOf(t, queued.ID)
	require.Equal(t, healthautoexport.KindImport, job.Kind)
	require.Equal(t, "import.hae", job.Kind)
	require.Equal(t, fmt.Sprintf("import:%d", e.user.ID), job.SerialKey)
	require.JSONEq(t, fmt.Sprintf(`{"importId": %d}`, imp.ID), string(job.Payload))
	require.Equal(t, store.JobCompleted, job.Status)
}

// Given payloads with items in metrics, workouts in version 2, symptoms, cycleTracking and
// heartRateNotifications, and a section that the help center does not list, when their job runs,
// then the import completes without counting them, and its inbox file is deleted.
func TestImportJob_SectionsStoredLater_CompletesWithoutCountingThem(t *testing.T) {
	t.Parallel()

	for _, name := range []string{"metrics.json", "workouts.json", "events.json"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			e := newJobEnv(t)
			imp, _ := e.push(t, fixture(t, name), appClient())

			e.tick(t.Context(), t)

			got := e.importOf(t, imp.ID)
			require.Equal(t, store.ImportCompleted, got.Status)
			require.Zero(t, got.Report.Total)
			require.Empty(t, got.Report.Types)
			require.Empty(t, got.Report.Errors)
			e.requireInboxFile(t, got, false)
		})
	}
}

// Given a payload with a workout in version 1 shape after a stateOfMind item, when its job reaches
// the workout, then the import fails without retry, with a sample error message that tells to set
// Export Version to 2 in the automation, the item before it stays counted, also when it shares its
// batch with the workout, and its inbox file stays.
func TestImportJob_WorkoutInVersion1Shape_FailsWithoutRetryAndKeepsTheFile(t *testing.T) {
	t.Parallel()

	for _, batchSize := range []int{1, ingest.DefaultBatchSize} {
		t.Run(fmt.Sprintf("batches of %d", batchSize), func(t *testing.T) {
			t.Parallel()

			e := newJobEnvWithBatches(t, batchSize)
			imp, queued := e.push(t, fixture(t, "version1.json"), appClient())

			e.tick(t.Context(), t)

			got := e.importOf(t, imp.ID)
			require.Equal(t, store.ImportFailed, got.Status)
			require.False(t, got.FinishedAt.IsZero())
			require.Equal(t, []string{healthautoexport.ErrVersion1.Error()}, got.Report.Errors)
			require.Contains(t, got.Report.Errors[0], "set Export Version to 2 in the automation")
			require.Equal(t, store.ImportCounters{Received: 1, Unsupported: 1}, got.Report.Total,
				"the stateOfMind item before the workout stays counted, the ecg item after it is never read")
			e.requireInboxFile(t, got, true)

			job := e.jobOf(t, queued.ID)
			require.Equal(t, store.JobFailed, job.Status, "the job is not retried")
			require.Equal(t, int64(1), job.Attempts)
			e.requireIdle(t)
		})
	}
}

// Given a body that is not JSON, or whose top level has no data object, when its job runs, then the
// import fails without retry with a fixed reason as its sample error message, and its inbox file
// stays. The job reads the body in one pass: what the batches before the invalid part counted stays.
func TestImportJob_BodyThatIsNotAPayload_FailsWithoutRetry(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		payload string
		reason  string
		total   store.ImportCounters
	}{
		{name: "not JSON", payload: "Date/Time,Step Count (count)\n2026-11-30 08:00:00,1240\n", reason: "invalid payload: payload is not valid JSON at byte 1"},
		{name: "no data object", payload: `{"metrics": []}`, reason: "invalid payload: payload has no data object"},
		{name: "data not an object", payload: `{"data": []}`, reason: "invalid payload: data is not an object"},
		{
			name: "invalid after some items", payload: `{"data": {"stateOfMind": [{}], "ecg": {}}}`,
			reason: "invalid payload: ecg is not an array", total: store.ImportCounters{Received: 1, Unsupported: 1},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			e := newJobEnv(t)
			imp, queued := e.push(t, []byte(tt.payload), appClient())

			e.tick(t.Context(), t)

			got := e.importOf(t, imp.ID)
			require.Equal(t, store.ImportFailed, got.Status)
			require.Equal(t, []string{tt.reason}, got.Report.Errors)
			require.Equal(t, tt.total, got.Report.Total)
			e.requireInboxFile(t, got, true)

			job := e.jobOf(t, queued.ID)
			require.Equal(t, store.JobFailed, job.Status, "the job is not retried")
			require.Equal(t, int64(1), job.Attempts)
			e.requireIdle(t)
		})
	}
}

// Given a job stopped after some batches, when it runs again, then it resumes after the stored
// position, and the import completes with the report of an uninterrupted run.
func TestImportJob_StoppedAfterSomeBatches_ResumesWithTheReportOfAnUninterruptedRun(t *testing.T) {
	t.Parallel()

	payload := fixture(t, "unsupported.json")

	uninterrupted := newJobEnv(t)
	whole, _ := uninterrupted.push(t, payload, appClient())
	uninterrupted.tick(t.Context(), t)

	want := uninterrupted.importOf(t, whole.ID).Report
	require.Equal(t, int64(5), want.Total.Received)

	e := newJobEnv(t)
	imp, queued := e.push(t, payload, appClient())

	stopped, stop := context.WithCancel(t.Context())

	e.hook.set(func(ctx context.Context, index int) error {
		if index == 2 {
			// The process stops once the first two batches are committed.
			stop()
			<-ctx.Done()
		}

		return nil
	})

	e.tick(stopped, t)
	e.hook.set(nil)

	interrupted := e.importOf(t, imp.ID)
	require.Equal(t, store.ImportRunning, interrupted.Status)
	require.Equal(t, int64(2), interrupted.Report.Total.Received, "two batches are committed")
	e.requireInboxFile(t, interrupted, true)

	e.clk.Advance(jobLease + time.Second)
	e.tick(t.Context(), t)

	got := e.importOf(t, imp.ID)
	require.Equal(t, store.ImportCompleted, got.Status)
	require.Equal(t, want, got.Report)
	e.requireInboxFile(t, got, false)
	require.Equal(t, store.JobCompleted, e.jobOf(t, queued.ID).Status)
}

// Given the two requests of a batched run, which share their sessionId, when their jobs run, then
// they are two imports with the same sessionId, each completing on its own with its own report.
func TestImportJob_BatchedRun_EachRequestCompletesOnItsOwn(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)

	batchClient := map[string]string{
		"name":           "Health Auto Export",
		"automationId":   "2B4D6F80-A1C3-4E5F-8789-0A1B2C3D4E5F",
		"automationName": "Verve metrics",
		"aggregation":    "Hours",
		"period":         "Since Last Sync",
		"sessionId":      "9C8B7A6D-5E4F-4321-8765-0F1E2D3C4B5A",
	}

	first, _ := e.push(t, fixture(t, "batch-1.json"), batchClient)
	second, _ := e.push(t, fixture(t, "batch-2.json"), batchClient)
	require.NotEqual(t, first.ID, second.ID)
	require.NotEqual(t, first.InboxFile, second.InboxFile)

	e.tick(t.Context(), t)
	e.tick(t.Context(), t)
	e.requireIdle(t)

	gotFirst, gotSecond := e.importOf(t, first.ID), e.importOf(t, second.ID)

	require.Equal(t, store.ImportCompleted, gotFirst.Status)
	require.Equal(t, store.ImportCompleted, gotSecond.Status)
	require.Equal(t, batchClient["sessionId"], gotFirst.Client["sessionId"])
	require.Equal(t, batchClient["sessionId"], gotSecond.Client["sessionId"])
	require.Zero(t, gotFirst.Report.Total, "the metrics of the first request are stored by #316")
	require.Equal(t, store.ImportCounters{Received: 1, Unsupported: 1}, gotSecond.Report.Total)
	e.requireInboxFile(t, gotFirst, false)
	e.requireInboxFile(t, gotSecond, false)
}
