package applexml_test

import (
	"context"
	"errors"
	"iter"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/klauspost/compress/zstd"
	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/ingest/applexml"
	"github.com/gauthier-se/verve/internal/store"
	"github.com/gauthier-se/verve/internal/store/sqlite"
	"github.com/gauthier-se/verve/internal/store/sqlite/sqlitetest"
	"github.com/gauthier-se/verve/internal/synthexport"
	"github.com/gauthier-se/verve/internal/workouts"
	"github.com/gauthier-se/verve/internal/workouts/route"
)

// importTime is the current time of the store of the pipeline tests, when their imports are
// created.
var importTime = time.Date(2026, 11, 16, 20, 0, 0, 0, time.UTC)

// importer runs the fixture, written as a zip, through a pipeline with the duplicate detector, on a
// migrated store in a fresh temporary directory, closed at the end of the test.
type importer struct {
	store    store.Store
	user     store.User
	pipeline *ingest.Pipeline
	// export is the path of the zip of the fixture.
	export string
}

// newImporter returns an importer of a new user, whose pipeline has the changes of opts.
func newImporter(t *testing.T, opts ...func(*ingest.Config)) *importer {
	t.Helper()

	ctx := t.Context()

	db := sqlitetest.Open(t, filepath.Join(t.TempDir(), "verve.db"))

	s := sqlite.New(db, clock.NewFake(importTime))
	t.Cleanup(func() { require.NoError(t, s.Close(context.Background())) })

	cat, err := catalog.Shipped()
	require.NoError(t, err)
	require.NoError(t, s.MetricTypes().Sync(ctx, cat))

	activities, err := catalog.ShippedActivities()
	require.NoError(t, err)

	user, err := s.Users().Create(ctx, store.NewUser{Username: "alex", Role: store.RoleMember})
	require.NoError(t, err)

	enc, err := zstd.NewWriter(nil)
	require.NoError(t, err)

	dec, err := zstd.NewReader(nil, zstd.WithDecoderMaxMemory(64<<20))
	require.NoError(t, err)

	t.Cleanup(func() {
		require.NoError(t, enc.Close())
		dec.Close()
	})

	cfg := ingest.Config{
		Store:      s,
		Catalog:    cat,
		Activities: activities,
		Codec:      route.NewCodec(enc, dec),
		Duplicates: workouts.NewDetector(activities),
	}

	for _, opt := range opts {
		opt(&cfg)
	}

	return &importer{store: s, user: user, export: writeExport(t, t.TempDir(), synthexport.Fixture()), pipeline: ingest.NewPipeline(cfg)}
}

// running returns a new running XML import of the user.
func (im *importer) running(t *testing.T) store.Import {
	t.Helper()

	ctx := t.Context()

	imp, err := im.store.Imports().Create(ctx, store.NewImport{UserID: im.user.ID, Origin: store.OriginXML})
	require.NoError(t, err)

	imp, err = im.store.Imports().SetStatus(ctx, im.user.ID, imp.ID, store.ImportRunning)
	require.NoError(t, err)

	return imp
}

// importOf returns the import of id of the user.
func (im *importer) importOf(t *testing.T, id int64) store.Import {
	t.Helper()

	imp, err := im.store.Imports().Get(t.Context(), im.user.ID, id)
	require.NoError(t, err)

	return imp
}

// profile returns the stored profile of the user.
func (im *importer) profile(t *testing.T) store.Profile {
	t.Helper()

	profile, err := im.store.Profiles().Get(t.Context(), im.user.ID)
	require.NoError(t, err)

	return profile
}

// runDocument imports the document doc in a new running XML import, and returns the import once
// the run is over.
func (im *importer) runDocument(t *testing.T, doc string) store.Import {
	t.Helper()

	ctx := t.Context()
	imp := im.running(t)

	require.NoError(t, im.pipeline.Run(ctx, im.user.ID, imp.ID, applexml.Records(ctx, strings.NewReader(doc))))

	return im.importOf(t, imp.ID)
}

// run imports the zip of the fixture in a new running XML import, and returns the import
// once the run is over.
func (im *importer) run(t *testing.T) store.Import {
	t.Helper()

	ctx := t.Context()
	imp := im.running(t)

	f, err := os.Open(im.export)
	require.NoError(t, err)

	defer func() { require.NoError(t, f.Close()) }()

	export, err := applexml.Open(ctx, f)
	require.NoError(t, err)

	require.NoError(t, im.pipeline.Run(ctx, im.user.ID, imp.ID, export.Records(ctx)))

	return im.importOf(t, imp.ID)
}

// workouts returns every stored workout of the user, the duplicates included.
func (im *importer) workouts(t *testing.T) []store.Workout {
	t.Helper()

	all, err := im.store.Workouts().List(t.Context(), im.user.ID, store.WorkoutsQuery{
		From:           time.Date(1990, 1, 1, 0, 0, 0, 0, time.UTC),
		To:             time.Date(2100, 1, 1, 0, 0, 0, 0, time.UTC),
		Limit:          1000,
		WithDuplicates: true,
	})
	require.NoError(t, err)

	return all
}

// Given the fixture imported twice through the pipeline, then the second run inserts no workout,
// and the third-party copy of the run is stored apart, the duplicate flag of #250 marking it.
func TestRecords_FixtureImportedTwice_InsertsNoWorkoutTheSecondTime(t *testing.T) {
	t.Parallel()

	im := newImporter(t)

	first := im.run(t)
	require.Equal(t, int64(5), first.Report.Workouts.Received)
	require.Equal(t, int64(5), first.Report.Workouts.Inserted)
	require.Zero(t, first.Report.Workouts.Invalid)

	stored := im.workouts(t)
	require.Len(t, stored, 5)

	second := im.run(t)
	require.Equal(t, store.ImportCounters{Received: 5, Duplicates: 5}, second.Report.Workouts)
	require.Equal(t, stored, im.workouts(t), "the second run changes no workout")

	var watchRun, stravaRun store.Workout

	for _, w := range stored {
		require.Empty(t, w.ExternalID, "a workout of export.xml has no uuid")

		switch {
		case w.Start.Equal(time.Date(2025, 12, 30, 6, 0, 0, 0, time.UTC)):
			watchRun = w
		case w.Start.Equal(time.Date(2025, 12, 30, 6, 0, 5, 0, time.UTC)):
			stravaRun = w
		}
	}

	require.NotZero(t, watchRun.ID, "the run of the watch is stored")
	require.NotZero(t, stravaRun.ID, "the copy of Strava is stored apart")
	require.Equal(t, watchRun.ID, stravaRun.DuplicateOf, "the copy of Strava duplicates the run of the watch")
	require.Zero(t, watchRun.DuplicateOf)
	require.NotEqual(t, watchRun.SourceID, stravaRun.SourceID)

	for _, w := range stored {
		if w.ID != stravaRun.ID {
			require.Zero(t, w.DuplicateOf, "workout %d duplicates nothing", w.ID)
		}
	}

	require.Zero(t, first.Report.Workouts.Warnings, "every route of the zip is whole")

	rt, err := im.store.Workouts().GetRoute(t.Context(), im.user.ID, watchRun.ID)
	require.NoError(t, err)
	require.Equal(t, 25, rt.PointCount, "the route of the run is stored with it")
}

// exportDate is the ExportDate element of the documents of the tests, which comes before Me.
const exportDate = `<ExportDate value="2026-01-05 09:00:00 +0100"/>`

// prefilled is the profile of a user without one, once they import a Me element of the date of
// birth 1990-06-15 and the sex HKBiologicalSexFemale.
func prefilled() store.Profile {
	return store.Profile{
		DateOfBirth: &store.ProfileField[time.Time]{
			Value: time.Date(1990, 6, 15, 0, 0, 0, 0, time.UTC), Origin: store.ProfileAppleHealth,
		},
		Sex: &store.ProfileField[string]{Value: "female", Origin: store.ProfileAppleHealth},
	}
}

// Given an export whose Me element has the date of birth 1990-06-15 and the sex
// HKBiologicalSexFemale, when a user without a profile imports it, then their profile has the date
// of birth 1990-06-15 and the sex female, both with the origin apple_health. Me and its blood type,
// skin type and other attributes count nowhere in the report: neither as a record received, nor as
// unsupported or invalid, and without a sample error message (criteria 1 and 5).
func TestPipeline_Me_PrefillsTheProfileAndCountsNowhere(t *testing.T) {
	t.Parallel()

	im := newImporter(t)

	imp := im.runDocument(t, document(
		exportDate,
		me(dateOfBirth, "1990-06-15", sex, "HKBiologicalSexFemale",
			"HKCharacteristicTypeIdentifierBloodType", "HKBloodTypeAPositive",
			"HKCharacteristicTypeIdentifierFitzpatrickSkinType", "HKFitzpatrickSkinTypeIII",
			"HKCharacteristicTypeIdentifierCardioFitnessMedicationsUse", "None"),
		heartRate,
	))

	require.Equal(t, prefilled(), im.profile(t))
	require.Equal(t, store.ImportCounters{Received: 1, Inserted: 1}, imp.Report.Total)
	require.Equal(t, map[string]store.ImportCounters{"heart_rate": {Received: 1, Inserted: 1}}, imp.Report.Types)
	require.Zero(t, imp.Report.Workouts)
	require.Empty(t, imp.Report.Errors)
}

// Given a date of birth that FR-7 refuses, not a date, before 1900-01-01 or less than 13 years
// before today, then the import leaves it as it is and stores the sex. Today is the day the import
// was created, 2026-11-16 at 20:00 UTC, in the timezone of the user, so that a resumed import ends
// as an uninterrupted one (criterion 2).
func TestPipeline_Me_DateOfBirthThatFR7Refuses_IsLeftAsItIs(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name        string
		dateOfBirth string
		timezone    string
		stored      bool
	}{
		{name: "not a date", dateOfBirth: "1990-15-06"},
		{name: "a date in another format", dateOfBirth: "15/06/1990"},
		{name: "before 1900-01-01", dateOfBirth: "1899-12-31"},
		{name: "1900-01-01", dateOfBirth: "1900-01-01", stored: true},
		{name: "13 years before today", dateOfBirth: "2013-11-16", stored: true},
		{name: "less than 13 years before today", dateOfBirth: "2013-11-17"},
		{
			name: "13 years before today in the timezone of the user", dateOfBirth: "2013-11-17",
			timezone: "Pacific/Kiritimati", stored: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			im := newImporter(t)

			if tt.timezone != "" {
				_, err := im.store.Preferences().Set(t.Context(), im.user.ID, store.Preferences{Timezone: tt.timezone})
				require.NoError(t, err)
			}

			im.runDocument(t, document(exportDate, me(dateOfBirth, tt.dateOfBirth, sex, "HKBiologicalSexMale"), heartRate))

			want := store.Profile{Sex: &store.ProfileField[string]{Value: "male", Origin: store.ProfileAppleHealth}}

			if tt.stored {
				date, err := time.Parse(time.DateOnly, tt.dateOfBirth)
				require.NoError(t, err)

				want.DateOfBirth = &store.ProfileField[time.Time]{Value: date, Origin: store.ProfileAppleHealth}
			}

			require.Equal(t, want, im.profile(t))
		})
	}
}

// errStopped is the error of a read stopped by stoppingAfter, as a process that shuts down.
var errStopped = errors.New("stopped")

// stoppingAfter returns the first n records of seq, then errStopped.
func stoppingAfter(seq iter.Seq2[ingest.Record, error], n int) iter.Seq2[ingest.Record, error] {
	return func(yield func(ingest.Record, error) bool) {
		read := 0

		for r, err := range seq {
			if read == n {
				yield(ingest.Record{}, errStopped)

				return
			}

			read++

			if !yield(r, err) {
				return
			}
		}
	}
}

// Given an import of an export whose Me element is in its first batch, stopped before that batch is
// committed or after, when it resumes, then the profile and the report end as after an uninterrupted
// run (criterion 6).
func TestPipeline_Me_ResumedImportEndsAsAnUninterruptedRun(t *testing.T) {
	t.Parallel()

	doc := document(exportDate, me(dateOfBirth, "1990-06-15", sex, "HKBiologicalSexFemale"), heartRate, steps, sleep)
	batches := func(cfg *ingest.Config) { cfg.BatchSize = 2 }

	whole := newImporter(t, batches)
	want := whole.runDocument(t, doc)
	require.Equal(t, prefilled(), whole.profile(t))

	tests := []struct {
		name string
		// read is how many records the stopped run reads.
		read     int
		position int64
		profile  store.Profile
	}{
		{name: "stopped before the batch of Me is committed", read: 1, profile: store.Profile{}},
		{
			name: "stopped after the batch of Me is committed", read: 3,
			position: offset(t, doc, "<Record", 0) + 1, profile: prefilled(),
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			ctx := t.Context()
			im := newImporter(t, batches)
			imp := im.running(t)

			err := im.pipeline.Run(ctx, im.user.ID, imp.ID, stoppingAfter(applexml.Records(ctx, strings.NewReader(doc)), tt.read))
			require.ErrorIs(t, err, errStopped)
			require.Equal(t, tt.position, im.importOf(t, imp.ID).Position)
			require.Equal(t, tt.profile, im.profile(t))

			require.NoError(t, im.pipeline.Run(ctx, im.user.ID, imp.ID, applexml.Records(ctx, strings.NewReader(doc))))

			got := im.importOf(t, imp.ID)
			require.Equal(t, want.Position, got.Position)
			require.Equal(t, want.Report, got.Report)
			require.Equal(t, prefilled(), im.profile(t))
		})
	}
}
