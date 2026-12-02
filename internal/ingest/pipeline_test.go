package ingest_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"iter"
	"maps"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/klauspost/compress/zstd"
	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/store"
	"github.com/gauthier-se/verve/internal/store/sqlite"
	"github.com/gauthier-se/verve/internal/workouts"
	"github.com/gauthier-se/verve/internal/workouts/route"
)

// pipelineTime is the current time of the store of the pipeline tests, when their imports are
// created.
var pipelineTime = time.Date(2026, 11, 10, 20, 0, 0, 0, time.UTC)

// pipelineEnv is a migrated store with the shipped catalog synchronized and a user, and the
// catalogs and the codec of a pipeline.
type pipelineEnv struct {
	// path is the path of the database of store.
	path       string
	store      store.Store
	user       store.User
	catalog    *catalog.Catalog
	activities *catalog.Activities
	codec      *route.Codec
}

// newPipelineEnv returns an environment on a database in a fresh temporary directory, closed at the
// end of the test.
func newPipelineEnv(t *testing.T) *pipelineEnv {
	t.Helper()

	return newPipelineEnvOn(t, clock.NewFake(pipelineTime))
}

// newPipelineEnvOn returns an environment as newPipelineEnv does, whose store runs on clk.
func newPipelineEnvOn(t *testing.T, clk clock.Clock) *pipelineEnv {
	t.Helper()

	ctx := t.Context()

	path := filepath.Join(t.TempDir(), "verve.db")

	db, err := sqlite.Open(ctx, path)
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

	return &pipelineEnv{
		path:       path,
		store:      s,
		user:       user,
		catalog:    cat,
		activities: activities,
		codec:      route.NewCodec(enc, dec),
	}
}

// pipeline returns a pipeline of the environment, configured by opts.
func (e *pipelineEnv) pipeline(opts ...func(*ingest.Config)) *ingest.Pipeline {
	cfg := ingest.Config{Store: e.store, Catalog: e.catalog, Activities: e.activities, Codec: e.codec}
	for _, opt := range opts {
		opt(&cfg)
	}

	return ingest.NewPipeline(cfg)
}

// running creates a running import of origin for the user.
func (e *pipelineEnv) running(t *testing.T, origin store.Origin) store.Import {
	t.Helper()

	imp, err := e.store.Imports().Create(t.Context(), store.NewImport{UserID: e.user.ID, Origin: origin})
	require.NoError(t, err)

	imp, err = e.store.Imports().SetStatus(t.Context(), e.user.ID, imp.ID, store.ImportRunning)
	require.NoError(t, err)

	return imp
}

// run runs records through a default pipeline, in a new running import of origin, and returns the
// import once the run is over.
func (e *pipelineEnv) run(t *testing.T, origin store.Origin, records ...ingest.Record) store.Import {
	t.Helper()

	return e.runOn(t, e.pipeline(), origin, records...)
}

// runOn runs records through pipeline, in a new running import of origin, and returns the import
// once the run is over.
func (e *pipelineEnv) runOn(t *testing.T, pipeline *ingest.Pipeline, origin store.Origin, records ...ingest.Record) store.Import {
	t.Helper()

	imp := e.running(t, origin)
	require.NoError(t, pipeline.Run(t.Context(), e.user.ID, imp.ID, recordsOf(records...)))

	return e.importOf(t, imp.ID)
}

// importOf returns the stored import of id.
func (e *pipelineEnv) importOf(t *testing.T, id int64) store.Import {
	t.Helper()

	imp, err := e.store.Imports().Get(t.Context(), e.user.ID, id)
	require.NoError(t, err)

	return imp
}

// metricType returns the stored type of identifier.
func (e *pipelineEnv) metricType(t *testing.T, identifier string) store.MetricType {
	t.Helper()

	mt, err := e.store.MetricTypes().GetByIdentifier(t.Context(), identifier)
	require.NoError(t, err)

	return mt
}

// samples returns every stored sample of the user of the type of identifier.
func (e *pipelineEnv) samples(t *testing.T, identifier string) []store.Sample {
	t.Helper()

	samples, err := e.store.Samples().List(t.Context(), e.user.ID, store.SamplesQuery{
		TypeID: e.metricType(t, identifier).ID,
		From:   time.Date(1990, 1, 1, 0, 0, 0, 0, time.UTC),
		To:     time.Date(2100, 1, 1, 0, 0, 0, 0, time.UTC),
		Limit:  10000,
	})
	require.NoError(t, err)

	return samples
}

// workouts returns every stored workout of the user, most recent first.
func (e *pipelineEnv) workouts(t *testing.T) []store.Workout {
	t.Helper()

	workouts, err := e.store.Workouts().List(t.Context(), e.user.ID, store.WorkoutsQuery{
		From:  time.Date(1990, 1, 1, 0, 0, 0, 0, time.UTC),
		To:    time.Date(2100, 1, 1, 0, 0, 0, 0, time.UTC),
		Limit: 1000,
	})
	require.NoError(t, err)

	return workouts
}

// recordsOf returns the records, each at its index in records.
func recordsOf(records ...ingest.Record) iter.Seq2[ingest.Record, error] {
	return func(yield func(ingest.Record, error) bool) {
		for i, r := range records {
			r.Position = int64(i)
			if !yield(r, nil) {
				return
			}
		}
	}
}

// quantity returns a record of s.
func quantity(s ingest.QuantitySample) ingest.Record {
	return ingest.Record{Quantity: &s}
}

// category returns a record of s.
func category(s ingest.CategorySample) ingest.Record {
	return ingest.Record{Category: &s}
}

// workoutRecord returns a record of w.
func workoutRecord(w ingest.Workout) ingest.Record {
	return ingest.Record{Workout: &w}
}

// heartRates returns n heart rate samples of the watch without uuid, one minute apart, each before
// the previous one.
func heartRates(n int) []ingest.Record {
	records := make([]ingest.Record, n)

	for i := range records {
		s := quantitySample()
		s.UUID = ""
		s.Start = time.Date(2026, 11, 10, 7, 0, 0, 0, time.UTC).Add(-time.Duration(i) * time.Minute).Format(time.RFC3339)
		s.End = s.Start
		records[i] = quantity(s)
	}

	return records
}

// Given a stream of normalized records, when the pipeline runs, then it writes them in
// transactions of at most 5,000 records, each storing the position of the next record with the
// batch.
func TestRun_WritesInTransactionsOfAtMost5000Records(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)
	ctx := t.Context()
	imp := env.running(t, store.OriginNative)
	records := heartRates(5001)

	var positions []int64

	seq := func(yield func(ingest.Record, error) bool) {
		for i, r := range records {
			stored := env.importOf(t, imp.ID)
			positions = append(positions, stored.Position)

			r.Position = int64(i)
			if !yield(r, nil) {
				return
			}
		}
	}

	require.NoError(t, env.pipeline().Run(ctx, env.user.ID, imp.ID, seq))

	require.Len(t, positions, 5001)
	require.Equal(t, int64(0), positions[4999], "nothing is committed before 5,000 records")
	require.Equal(t, int64(5000), positions[5000], "the first 5,000 records are committed together")

	got := env.importOf(t, imp.ID)
	require.Equal(t, int64(5001), got.Position)
	require.Equal(t, store.ImportCounters{Received: 5001, Inserted: 5001}, got.Report.Total)
	require.Equal(t, map[string]store.ImportCounters{"heart_rate": {Received: 5001, Inserted: 5001}}, got.Report.Types)
	require.Len(t, env.samples(t, "HKQuantityTypeIdentifierHeartRate"), 5001)
}

// Given an identifier of the catalog, then the record gets that type. Given an identifier listed as
// unsupported, then it is counted unsupported, under the identifier as received, and dropped. Given
// another identifier, then an uncurated type is created with the kind and unit of the record.
func TestRun_MapsIdentifiersToTypes(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)

	ecg := quantitySample()
	ecg.UUID, ecg.Type = "", "HKDataTypeIdentifierElectrocardiogram"

	uv := quantitySample()
	uv.UUID, uv.Type, uv.Value, uv.Unit = "", "HKQuantityTypeIdentifierPollenIndex", 3, "count"

	mood := categorySample()
	mood.UUID, mood.Type, mood.Value = "", "HKCategoryTypeIdentifierLucidDream", "HKCategoryValueLucidDreamVivid"

	imp := env.run(t, store.OriginNative, quantity(quantitySample()), quantity(ecg), quantity(uv), category(mood))

	require.Equal(t, map[string]store.ImportCounters{
		"heart_rate":                            {Received: 1, Inserted: 1},
		"HKDataTypeIdentifierElectrocardiogram": {Received: 1, Unsupported: 1},
		"pollen_index":                          {Received: 1, Inserted: 1},
		"lucid_dream":                           {Received: 1, Inserted: 1},
	}, imp.Report.Types)
	require.Equal(t, store.ImportCounters{Received: 4, Inserted: 3, Unsupported: 1}, imp.Report.Total)

	hr := env.samples(t, "HKQuantityTypeIdentifierHeartRate")
	require.Len(t, hr, 1)
	require.InDelta(t, 62.0, hr[0].Value, 1e-9)

	_, err := env.store.MetricTypes().GetByIdentifier(t.Context(), ecg.Type)
	require.ErrorIs(t, err, store.ErrNotFound, "an unsupported identifier gets no type")

	uvType := env.metricType(t, uv.Type)
	require.Equal(t, catalog.KindQuantity, uvType.Kind)
	require.Equal(t, "count", uvType.Unit)
	require.False(t, uvType.Curated)
	require.Len(t, env.samples(t, uv.Type), 1)

	moodType := env.metricType(t, mood.Type)
	require.Equal(t, catalog.KindCategory, moodType.Kind)
	require.False(t, moodType.Curated)

	moods := env.samples(t, mood.Type)
	require.Len(t, moods, 1)
	require.Equal(t, "HKCategoryValueLucidDreamVivid", moods[0].Category, "an uncurated type keeps its values as received")
}

// Given a category sample of a curated type, then it stores the key of its value, or the value as
// received when the catalog does not list it.
func TestRun_StoresTheKeysOfCategoryValues(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)

	core := categorySample()

	future := categorySample()
	future.UUID, future.Start, future.End = "", "2026-11-10T03:00:00+01:00", "2026-11-10T03:30:00+01:00"
	future.Value = "HKCategoryValueSleepAnalysisAsleepDreaming"

	imp := env.run(t, store.OriginNative, category(core), category(future))
	require.Equal(t, store.ImportCounters{Received: 2, Inserted: 2}, imp.Report.Total)

	samples := env.samples(t, core.Type)
	require.Len(t, samples, 2)
	require.Equal(t, "asleep_core", samples[0].Category)
	require.Equal(t, "HKCategoryValueSleepAnalysisAsleepDreaming", samples[1].Category)
}

// resolveCounting is a store whose transactions count the calls of Resolve, by source name.
type resolveCounting struct {
	store.Store

	resolves map[string]int
}

func (s *resolveCounting) WithTx(ctx context.Context, fn func(context.Context, store.Repositories) error) error {
	return s.Store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		return fn(ctx, resolveCountingTx{Repositories: tx, s: s})
	})
}

type resolveCountingTx struct {
	store.Repositories

	s *resolveCounting
}

func (tx resolveCountingTx) Sources() store.SourcesRepository {
	return resolveCountingSources{SourcesRepository: tx.Repositories.Sources(), s: tx.s}
}

type resolveCountingSources struct {
	store.SourcesRepository

	s *resolveCounting
}

func (r resolveCountingSources) Resolve(ctx context.Context, userID int64, info store.SourceInfo, kind store.SourceKind, seenAt time.Time) (store.Source, error) {
	r.s.resolves[info.Name]++

	return r.SourcesRepository.Resolve(ctx, userID, info, kind, seenAt)
}

// Given records, then their source is resolved and its kind detected, once per distinct source in
// a batch, and seen at the latest start of its records.
func TestRun_ResolvesEachSourceOncePerBatch(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)
	counting := &resolveCounting{Store: env.store, resolves: make(map[string]int)}
	imp := env.running(t, store.OriginNative)

	diary := store.SourceInfo{Name: "Glucose Diary", BundleID: "com.example.glucosediary"}
	glucose := quantitySample()
	glucose.UUID, glucose.Type, glucose.Value, glucose.Unit = "", "HKQuantityTypeIdentifierBloodGlucose", 5.4, "mmol<180.15588000005408>/L"
	glucose.Source = diary

	records := heartRates(4)
	slices.Reverse(records)
	records = slices.Insert(records, 2, quantity(glucose))

	pipeline := env.pipeline(func(cfg *ingest.Config) { cfg.Store, cfg.BatchSize = counting, 3 })
	require.NoError(t, pipeline.Run(t.Context(), env.user.ID, imp.ID, recordsOf(records...)))

	require.Equal(t, map[string]int{"Apple Watch": 2, "Glucose Diary": 1}, counting.resolves,
		"two batches of the watch, one of the diary")

	sources, err := env.store.Sources().List(t.Context(), env.user.ID)
	require.NoError(t, err)
	require.Len(t, sources, 2)

	byName := make(map[string]store.Source)
	for _, s := range sources {
		byName[s.Name] = s
	}

	require.Equal(t, store.SourceWatch, byName["Apple Watch"].Kind)
	require.Equal(t, store.SourceApp, byName["Glucose Diary"].Kind)
	require.Equal(t, time.Date(2026, 11, 10, 7, 0, 0, 0, time.UTC), byName["Apple Watch"].LastSeenAt)

	for _, s := range env.samples(t, "HKQuantityTypeIdentifierHeartRate") {
		require.Equal(t, byName["Apple Watch"].ID, s.SourceID)
	}

	glucoses := env.samples(t, glucose.Type)
	require.Len(t, glucoses, 1)
	require.Equal(t, byName["Glucose Diary"].ID, glucoses[0].SourceID)
}

// Given samples, then their natural key and rule follow dedup FR-1: from the uuid, whatever its
// case, with update_if_changed, from (type, source, start, end, value, category value) with ignore,
// or from (type, source, start, end) with replace for pre-aggregated points.
func TestRun_SampleKeysFollowTheRulesOfTheirOrigin(t *testing.T) {
	t.Parallel()

	withUUID := quantitySample()

	raw := quantitySample()
	raw.UUID = ""

	point := quantitySample()
	point.UUID, point.Type, point.Value, point.Unit = "", "HKQuantityTypeIdentifierStepCount", 1240, "count"
	point.End = "2026-11-10T09:00:00+01:00"
	point.PreAggregated = true

	tests := []struct {
		name   string
		first  ingest.QuantitySample
		again  func(*ingest.QuantitySample)
		want   store.ImportCounters
		values []float64
	}{
		{"UUIDSameValue", withUUID, func(*ingest.QuantitySample) {}, store.ImportCounters{Duplicates: 1}, []float64{62}},
		{"UUIDNewValue", withUUID, func(s *ingest.QuantitySample) { s.Value = 64 }, store.ImportCounters{Updated: 1}, []float64{64}},
		{"UUIDOtherCase", withUUID, func(s *ingest.QuantitySample) { s.UUID, s.Value = strings.ToLower(s.UUID), 64 }, store.ImportCounters{Updated: 1}, []float64{64}},
		{"RawSameValue", raw, func(*ingest.QuantitySample) {}, store.ImportCounters{Duplicates: 1}, []float64{62}},
		{"RawNewValue", raw, func(s *ingest.QuantitySample) { s.Value = 64 }, store.ImportCounters{Inserted: 1}, []float64{62, 64}},
		{"PointSameValue", point, func(*ingest.QuantitySample) {}, store.ImportCounters{Updated: 1}, []float64{1240}},
		{"PointNewValue", point, func(s *ingest.QuantitySample) { s.Value = 1300 }, store.ImportCounters{Updated: 1}, []float64{1300}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			env := newPipelineEnv(t)
			env.run(t, store.OriginNative, quantity(tt.first))

			again := tt.first
			tt.again(&again)

			imp := env.run(t, store.OriginNative, quantity(again))

			tt.want.Received = 1
			require.Equal(t, tt.want, imp.Report.Total)

			var values []float64
			for _, s := range env.samples(t, tt.first.Type) {
				values = append(values, s.Value)
			}

			require.InDeltaSlice(t, tt.values, values, 1e-9)
		})
	}
}

// Given the same records twice, then the second run counts zero inserts.
func TestRun_SameRecordsTwiceCountZeroInserts(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)

	raw := quantitySample()
	raw.UUID = ""

	records := []ingest.Record{quantity(quantitySample()), quantity(raw), category(categorySample()), workoutRecord(workout())}

	first := env.run(t, store.OriginNative, records...)
	require.Equal(t, store.ImportCounters{Received: 4, Inserted: 4}, first.Report.Total)

	second := env.run(t, store.OriginNative, records...)
	require.Equal(t, store.ImportCounters{Received: 4, Duplicates: 4}, second.Report.Total)
	require.Equal(t, store.ImportCounters{Received: 1, Duplicates: 1}, second.Report.Workouts)
}

// Given records of a name without device model, one after a record of a model of that name and one
// after a record of another model, each in its own batch, when the same records run again, then the
// second run inserts nothing (dedup FR-2).
func TestRun_SameRecordsWithoutModelAroundTwoModelsTwiceCountZeroInserts(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)

	record := func(model string, minute int) ingest.Record {
		s := quantitySample()
		s.UUID = ""
		s.Source = store.SourceInfo{Name: "Bluetooth Device", DeviceModel: model}
		s.Start = time.Date(2026, 11, 10, 7, minute, 0, 0, time.UTC).Format(time.RFC3339)
		s.End = s.Start

		return quantity(s)
	}

	records := []ingest.Record{record("AirPods Pro", 0), record("", 1), record("0x7777", 2), record("", 3)}
	batches := env.pipeline(func(cfg *ingest.Config) { cfg.BatchSize = 1 })

	first := env.runOn(t, batches, store.OriginXML, records...)
	require.Equal(t, store.ImportCounters{Received: 4, Inserted: 4}, first.Report.Total)

	second := env.runOn(t, batches, store.OriginXML, records...)
	require.Equal(t, store.ImportCounters{Received: 4, Duplicates: 4}, second.Report.Total)
}

// Given workouts with or without the location type of their adapter, then each stores the location
// type of its adapter, or else the one of its indoor flag, unknown without flag.
func TestRun_WorkoutLocationType_IsTheAdapterOneOrElseOfTheIndoorFlag(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name     string
		indoor   *bool
		location store.LocationType
		want     store.LocationType
	}{
		{name: "pool of the adapter, indoor flag", indoor: ptr(true), location: store.LocationPool, want: store.LocationPool},
		{name: "open water of the adapter, no flag", location: store.LocationOpenWater, want: store.LocationOpenWater},
		{name: "unknown of the adapter, outdoor flag", indoor: ptr(false), location: store.LocationUnknown, want: store.LocationUnknown},
		{name: "indoor flag only", indoor: ptr(true), want: store.LocationIndoor},
		{name: "outdoor flag only", indoor: ptr(false), want: store.LocationOutdoor},
		{name: "neither", want: store.LocationUnknown},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			env := newPipelineEnv(t)
			w := workout()
			w.Indoor, w.LocationType = tt.indoor, tt.location

			imp := env.run(t, store.OriginNative, workoutRecord(w))
			require.Equal(t, store.ImportCounters{Received: 1, Inserted: 1}, imp.Report.Workouts)

			stored := env.workouts(t)
			require.Len(t, stored, 1)
			require.Equal(t, tt.want, stored[0].LocationType)
			require.Equal(t, tt.indoor, stored[0].Indoor)
		})
	}
}

// Given workouts, then their natural key and rule follow dedup FR-1: (origin, external id) with
// update, or (activity type, source, start, end) with ignore, and their route is encoded and stored.
func TestRun_WorkoutKeysFollowTheirRulesAndRoutesAreStored(t *testing.T) {
	t.Parallel()

	t.Run("ExternalID", func(t *testing.T) {
		t.Parallel()

		env := newPipelineEnv(t)
		first := env.run(t, store.OriginNative, workoutRecord(workout()))
		require.Equal(t, store.ImportCounters{Received: 1, Inserted: 1}, first.Report.Workouts)

		stored := env.workouts(t)
		require.Len(t, stored, 1)

		w := stored[0]
		require.Equal(t, "running", w.Activity)
		require.Equal(t, "9E7D5C3B-1A2F-4E6D-8C0B-2F4A6E8C0D1B", w.ExternalID)
		require.Equal(t, store.OriginNative, w.Origin)
		require.Equal(t, first.ID, w.ImportID)
		require.Equal(t, time.Date(2026, 11, 10, 17, 0, 0, 0, time.UTC), w.Start)
		require.Equal(t, 3600, w.UTCOffset)
		require.InDelta(t, 1800, w.Duration, 1e-9)
		require.InDelta(t, 5210, *w.Distance, 1e-9)
		require.Equal(t, ptr(false), w.Indoor)
		require.Equal(t, store.LocationOutdoor, w.LocationType)
		require.Len(t, w.Events, 2)

		rt, err := env.store.Workouts().GetRoute(t.Context(), env.user.ID, w.ID)
		require.NoError(t, err)
		require.Equal(t, 2, rt.PointCount)
		require.Equal(t, store.RouteBox{MinLat: 48.8566, MinLon: 2.3522, MaxLat: 48.85662, MaxLon: 2.35224}, rt.Box)
		require.InDelta(t, 3.68, rt.Distance, 0.01)
		require.NotEmpty(t, rt.Polyline)

		points, err := env.codec.Decode(rt.Encoded)
		require.NoError(t, err)
		require.Len(t, points, 2)
		require.Equal(t, time.Date(2026, 11, 10, 17, 0, 1, 0, time.UTC), points[0].Time.UTC())

		same := env.run(t, store.OriginNative, workoutRecord(workout()))
		require.Equal(t, store.ImportCounters{Received: 1, Duplicates: 1}, same.Report.Workouts)

		longer := workout()
		longer.Totals.Distance = &ingest.Quantity{Value: 5.4, Unit: "km"}
		longer.UUID = strings.ToLower(longer.UUID)
		updated := env.run(t, store.OriginNative, workoutRecord(longer))
		require.Equal(t, store.ImportCounters{Received: 1, Updated: 1}, updated.Report.Workouts)

		stored = env.workouts(t)
		require.Len(t, stored, 1)
		require.Equal(t, w.ID, stored[0].ID)
		require.InDelta(t, 5400, *stored[0].Distance, 1e-9)
	})

	t.Run("WithoutExternalID", func(t *testing.T) {
		t.Parallel()

		env := newPipelineEnv(t)

		w := workout()
		w.UUID = ""
		env.run(t, store.OriginXML, workoutRecord(w))

		again := w
		again.Totals.Distance = &ingest.Quantity{Value: 5.4, Unit: "km"}
		same := env.run(t, store.OriginXML, workoutRecord(again))
		require.Equal(t, store.ImportCounters{Received: 1, Duplicates: 1}, same.Report.Workouts)

		later := w
		later.Start, later.End, later.Route = "2026-11-10T18:01:00+01:00", "2026-11-10T18:32:00+01:00", nil
		other := env.run(t, store.OriginXML, workoutRecord(later))
		require.Equal(t, store.ImportCounters{Received: 1, Inserted: 1}, other.Report.Workouts)

		stored := env.workouts(t)
		require.Len(t, stored, 2)
		require.InDelta(t, 5210, *stored[1].Distance, 1e-9, "ignore keeps the stored workout")
	})

	t.Run("DuplicateGainsTheRouteItLacked", func(t *testing.T) {
		t.Parallel()

		env := newPipelineEnv(t)

		bare := workout()
		bare.Route = nil
		env.run(t, store.OriginNative, workoutRecord(bare))

		imp := env.run(t, store.OriginNative, workoutRecord(workout()))
		require.Equal(t, store.ImportCounters{Received: 1, Duplicates: 1}, imp.Report.Workouts)

		rt, err := env.store.Workouts().GetRoute(t.Context(), env.user.ID, env.workouts(t)[0].ID)
		require.NoError(t, err)
		require.Equal(t, 2, rt.PointCount)
	})

	t.Run("UnknownActivityType", func(t *testing.T) {
		t.Parallel()

		env := newPipelineEnv(t)

		w := workout()
		w.ActivityType = "HKWorkoutActivityTypeSkyRunning"
		imp := env.run(t, store.OriginNative, workoutRecord(w))

		require.Equal(t, store.ImportCounters{Received: 1, Inserted: 1, Warnings: 1}, imp.Report.Workouts)
		require.Equal(t, []string{`record 0 (workout): activity type "HKWorkoutActivityTypeSkyRunning" is not a known activity type, stored as other`}, imp.Report.Errors)
		require.Equal(t, "other", env.workouts(t)[0].Activity)
	})
}

// Given a valid and an invalid record in one batch, then the valid one is stored and the invalid
// one counted with its reason, and the counters hold per type. A sample without type counts in the
// total only, and a suspicious one is stored, counted and explained.
func TestRun_ValidAndInvalidRecordsInOneBatch(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)

	bpm := quantitySample()
	bpm.UUID, bpm.Unit = "", "bpm"

	untyped := quantitySample()
	untyped.UUID, untyped.Type = "", ""

	nested := categorySample()
	nested.Metadata = json.RawMessage(`[1]`)

	ancient := quantitySample()
	ancient.UUID, ancient.Start, ancient.End = "", "1999-12-31T23:00:00+01:00", "1999-12-31T23:00:00+01:00"

	backwards := workout()
	backwards.End = "2026-11-10T17:00:00+01:00"

	nameless := quantitySample()
	nameless.UUID, nameless.Source = "", store.SourceInfo{DeviceModel: "Watch"}

	imp := env.run(t, store.OriginNative,
		quantity(quantitySample()), quantity(bpm), quantity(untyped), category(nested), quantity(ancient), workoutRecord(backwards),
		quantity(nameless))

	require.Equal(t, store.ImportReport{
		Total: store.ImportCounters{Received: 7, Inserted: 2, Invalid: 5, Suspicious: 1},
		Types: map[string]store.ImportCounters{
			"heart_rate":     {Received: 4, Inserted: 2, Invalid: 2, Suspicious: 1},
			"sleep_analysis": {Received: 1, Invalid: 1},
		},
		Workouts: store.ImportCounters{Received: 1, Invalid: 1},
		// The suspicious sample is stored, not invalid: it counts in the period.
		Period: store.ImportPeriod{
			Start: time.Date(1999, 12, 31, 22, 0, 0, 0, time.UTC),
			End:   time.Date(2026, 11, 10, 7, 0, 0, 0, time.UTC),
		},
		Errors: []string{
			`record 1 (HKQuantityTypeIdentifierHeartRate): unit "bpm" is not a unit of count/min`,
			`record 2: type is missing`,
			`record 3 (HKCategoryTypeIdentifierSleepAnalysis): metadata is not a JSON object`,
			`record 4 (HKQuantityTypeIdentifierHeartRate): start is before 2000 or more than one day after the import was created, stored as suspicious`,
			`record 5 (workout): end is before start`,
			`record 6 (HKQuantityTypeIdentifierHeartRate): source name is missing`,
		},
	}, imp.Report)

	require.Len(t, env.samples(t, "HKQuantityTypeIdentifierHeartRate"), 2)
	require.Empty(t, env.samples(t, "HKCategoryTypeIdentifierSleepAnalysis"))
	require.Empty(t, env.workouts(t))
}

// blockFake is a block rule set that records the keys of each batch that reads it and the counts
// that it is given, and returns the rules that rulesOf returns for the keys, none when it is nil.
type blockFake struct {
	rulesOf func(keys [][]byte) []store.BlockRule
	reads   [][][]byte
	counts  []map[int64]int64
}

func (b *blockFake) Read(_ context.Context, _ store.Repositories, _ int64, keys [][]byte) ([]store.BlockRule, error) {
	b.reads = append(b.reads, keys)

	if b.rulesOf == nil {
		return nil, nil
	}

	return b.rulesOf(keys), nil
}

func (b *blockFake) AddBlocked(_ context.Context, _ store.Repositories, _ int64, counts map[int64]int64) error {
	b.counts = append(b.counts, maps.Clone(counts))

	return nil
}

// dirtyFake is a dirty range recorder that keeps the ranges it is given.
type dirtyFake struct {
	ranges []ingest.DirtyRange
}

func (d *dirtyFake) Record(_ context.Context, _ store.Repositories, _ int64, ranges []ingest.DirtyRange) error {
	d.ranges = append(d.ranges, ranges...)

	return nil
}

// Given a block rule interface and a dirty range interface, then the pipeline calls both: each batch
// reads the block rules once, with the natural key of each valid record, drops the records they
// block and counts them under their rules, and the dirty ranges of the samples stored or changed,
// merged per type, are recorded in the batch.
func TestRun_CallsBlockRulesAndDirtyRanges(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)

	blocked := quantitySample()
	blocked.UUID = "11111111-2222-4333-8444-555555555555"

	overlapping := quantitySample()
	overlapping.UUID, overlapping.End, overlapping.Value = "", "2026-11-10T08:10:00+01:00", 70

	later := quantitySample()
	later.UUID, later.Start, later.End = "", "2026-11-10T10:00:00+01:00", "2026-11-10T10:00:00+01:00"

	records := []ingest.Record{
		quantity(quantitySample()), quantity(blocked), quantity(overlapping), quantity(later),
		category(categorySample()), workoutRecord(workout()),
	}

	blocks := &blockFake{rulesOf: func(keys [][]byte) []store.BlockRule {
		return []store.BlockRule{{ID: 7, Level: store.BlockRecord, Record: &store.BlockedRecord{NaturalKey: keys[1]}}}
	}}
	dirty := &dirtyFake{}
	imp := env.running(t, store.OriginNative)
	pipeline := env.pipeline(func(cfg *ingest.Config) { cfg.BlockRules, cfg.DirtyRanges = blocks, dirty })
	require.NoError(t, pipeline.Run(t.Context(), env.user.ID, imp.ID, recordsOf(records...)))

	hr := env.metricType(t, "HKQuantityTypeIdentifierHeartRate")
	sleep := env.metricType(t, "HKCategoryTypeIdentifierSleepAnalysis")

	require.Len(t, blocks.reads, 1, "one read for the batch")

	distinct := make(map[string]bool)
	for _, key := range blocks.reads[0] {
		require.NotEmpty(t, key)

		distinct[string(key)] = true
	}

	require.Len(t, distinct, 6, "the key of each record")
	require.Equal(t, []map[int64]int64{{7: 1}}, blocks.counts)

	got := env.importOf(t, imp.ID)
	require.Equal(t, store.ImportCounters{Received: 4, Inserted: 3, Blocked: 1}, got.Report.Types["heart_rate"])
	require.Len(t, env.samples(t, "HKQuantityTypeIdentifierHeartRate"), 3)

	require.Equal(t, []ingest.DirtyRange{
		{TypeID: hr.ID, From: time.Date(2026, 11, 10, 7, 0, 0, 0, time.UTC), To: time.Date(2026, 11, 10, 7, 10, 0, 0, time.UTC)},
		{TypeID: hr.ID, From: time.Date(2026, 11, 10, 9, 0, 0, 0, time.UTC), To: time.Date(2026, 11, 10, 9, 0, 0, 0, time.UTC)},
		{TypeID: sleep.ID, From: time.Date(2026, 11, 10, 0, 12, 0, 0, time.UTC), To: time.Date(2026, 11, 10, 1, 3, 30, 250_000_000, time.UTC)},
	}, dirty.ranges)

	dirty.ranges = nil
	again := env.running(t, store.OriginNative)
	require.NoError(t, pipeline.Run(t.Context(), env.user.ID, again.ID, recordsOf(records...)))
	require.Empty(t, dirty.ranges, "duplicates change no aggregate")
	require.Len(t, blocks.reads, 2, "the next batch reads the rules again")
}

// Given the dirty ranges of a pipeline whose aggregates nobody reads, and a user without block
// rules, then nothing is recorded and every record is stored.
func TestNoDirtyRanges_RecordNothing(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)

	require.NoError(t, ingest.NoDirtyRanges{}.Record(t.Context(), env.store, env.user.ID, []ingest.DirtyRange{{TypeID: 1}}))

	imp := env.run(t, store.OriginNative, quantity(quantitySample()), workoutRecord(workout()))
	require.Equal(t, store.ImportCounters{Received: 2, Inserted: 2}, imp.Report.Total)
}

// errSourceFailed is the error of a record source that fails.
var errSourceFailed = errors.New("source failed")

// failingAfter returns the records of seq up to the one at position stop, excluded, then
// errSourceFailed.
func failingAfter(seq iter.Seq2[ingest.Record, error], stop int64) iter.Seq2[ingest.Record, error] {
	return func(yield func(ingest.Record, error) bool) {
		for r, err := range seq {
			if r.Position == stop {
				yield(ingest.Record{}, errSourceFailed)

				return
			}

			if !yield(r, err) {
				return
			}
		}
	}
}

// resumeRecords are records of every outcome, for the runs that stop and resume.
func resumeRecords() []ingest.Record {
	bpm := quantitySample()
	bpm.UUID, bpm.Unit = "", "bpm"

	ecg := quantitySample()
	ecg.UUID, ecg.Type = "", "HKDataTypeIdentifierElectrocardiogram"

	records := heartRates(3)
	records = append(records, quantity(bpm), quantity(ecg), category(categorySample()), workoutRecord(workout()))

	return append(records, heartRates(2)...)
}

// Given a run stopped after a committed batch, when it resumes from the stored position, then the
// committed records are skipped and the final report equals the one of an uninterrupted run.
func TestRun_ResumesFromTheStoredPosition(t *testing.T) {
	t.Parallel()

	records := resumeRecords()
	batches := func(cfg *ingest.Config) { cfg.BatchSize = 3 }

	whole := newPipelineEnv(t)
	wholeImp := whole.running(t, store.OriginNative)
	require.NoError(t, whole.pipeline(batches).Run(t.Context(), whole.user.ID, wholeImp.ID, recordsOf(records...)))
	want := whole.importOf(t, wholeImp.ID)

	env := newPipelineEnv(t)
	imp := env.running(t, store.OriginNative)

	err := env.pipeline(batches).Run(t.Context(), env.user.ID, imp.ID, failingAfter(recordsOf(records...), 5))
	require.ErrorIs(t, err, errSourceFailed)

	stopped := env.importOf(t, imp.ID)
	require.Equal(t, int64(3), stopped.Position, "the first batch is committed, the second is not")
	require.Equal(t, store.ImportCounters{Received: 3, Inserted: 3}, stopped.Report.Total)

	require.NoError(t, env.pipeline(batches).Run(t.Context(), env.user.ID, imp.ID, recordsOf(records...)))

	got := env.importOf(t, imp.ID)
	require.Equal(t, want.Position, got.Position)
	require.Equal(t, want.Report, got.Report)
	require.Equal(t, store.ImportCounters{Received: 9, Inserted: 5, Duplicates: 2, Invalid: 1, Unsupported: 1}, got.Report.Total)
	require.Len(t, env.samples(t, "HKQuantityTypeIdentifierHeartRate"), 3, "heartRates(2) repeats two of the first samples")
}

// Given a payload that fails as a whole in the middle of a batch, such as at the first workout of
// Health Auto Export version 1, then the pipeline commits the records read before the failure, and
// returns it: they stay counted whatever the size of the batches.
func TestRun_PayloadRejectedInTheMiddleOfABatch_CommitsTheRecordsBeforeIt(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)
	imp := env.running(t, store.OriginHAE)
	rejection := ingest.Reject("the payload is in export version 1", errSourceFailed)

	seq := func(yield func(ingest.Record, error) bool) {
		for r, err := range recordsOf(heartRates(5)...) {
			if r.Position == 3 {
				yield(ingest.Record{}, rejection)

				return
			}

			if !yield(r, err) {
				return
			}
		}
	}

	err := env.pipeline(func(cfg *ingest.Config) { cfg.BatchSize = 2 }).Run(t.Context(), env.user.ID, imp.ID, seq)
	require.ErrorIs(t, err, rejection)

	got := env.importOf(t, imp.ID)
	require.Equal(t, int64(3), got.Position, "the record of the unfinished batch is committed")
	require.Equal(t, store.ImportCounters{Received: 3, Inserted: 3}, got.Report.Total)
	require.Len(t, env.samples(t, "HKQuantityTypeIdentifierHeartRate"), 3)
}

// Given a context cancelled between batches, then the pipeline stops at the next batch boundary,
// and the committed data stays.
func TestRun_StopsAtTheNextBatchBoundaryWhenCancelled(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)
	imp := env.running(t, store.OriginNative)
	ctx, cancel := context.WithCancel(t.Context())

	var read int

	seq := func(yield func(ingest.Record, error) bool) {
		for r, err := range recordsOf(heartRates(6)...) {
			if r.Position == 2 {
				cancel()
			}

			read++

			if !yield(r, err) {
				return
			}
		}
	}

	err := env.pipeline(func(cfg *ingest.Config) { cfg.BatchSize = 2 }).Run(ctx, env.user.ID, imp.ID, seq)
	require.ErrorIs(t, err, context.Canceled)
	require.Equal(t, 4, read, "the batch under way is read to its boundary, and no further")

	got := env.importOf(t, imp.ID)
	require.Equal(t, int64(2), got.Position)
	require.Equal(t, store.ImportCounters{Received: 2, Inserted: 2}, got.Report.Total)
	require.Len(t, env.samples(t, "HKQuantityTypeIdentifierHeartRate"), 2)
}

// deletion returns a record of the deletion of uuid.
func deletion(uuid string) ingest.Record {
	return ingest.Record{Deletion: &ingest.Deletion{UUID: uuid}}
}

// Given samples of a uuid of any origin, and workouts of a uuid of the origins native and xml, when
// a native payload sends a sample and deletes uuids after its samples and workouts, its own sample
// included, then the samples of those uuids and the native workout with its route are removed,
// whatever the case of the uuid, while the xml workout stays. Each removal counts as deleted under
// its type key or the workouts, the data availability follows, and the ranges of the samples
// removed are recorded as dirty.
func TestRun_DeletionsRemoveTheRecordsOfTheirUUID(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)
	ctx := t.Context()

	kept := quantitySample()
	kept.UUID, kept.Start, kept.End = "", "2026-11-10T10:00:00+01:00", "2026-11-10T10:00:00+01:00"

	env.run(t, store.OriginHAE, quantity(quantitySample()), quantity(kept))
	env.run(t, store.OriginXML, workoutRecord(workout()))
	env.run(t, store.OriginNative, workoutRecord(workout()))

	workouts := env.workouts(t)
	require.Len(t, workouts, 2)

	native := workouts[slices.IndexFunc(workouts, func(w store.Workout) bool { return w.Origin == store.OriginNative })]
	_, err := env.store.Workouts().GetRoute(ctx, env.user.ID, native.ID)
	require.NoError(t, err)

	dirty := &dirtyFake{}
	imp := env.running(t, store.OriginNative)
	pipeline := env.pipeline(func(cfg *ingest.Config) { cfg.DirtyRanges = dirty })
	require.NoError(t, pipeline.Run(ctx, env.user.ID, imp.ID, recordsOf(
		category(categorySample()),
		deletion(strings.ToLower(quantitySample().UUID)),
		deletion(workout().UUID),
		deletion(strings.ToLower(categorySample().UUID)),
	)))

	require.Equal(t, store.ImportReport{
		Total: store.ImportCounters{Received: 1, Inserted: 1, Deleted: 3},
		Types: map[string]store.ImportCounters{
			"heart_rate":     {Deleted: 1},
			"sleep_analysis": {Received: 1, Inserted: 1, Deleted: 1},
		},
		Workouts: store.ImportCounters{Deleted: 1},
		Period: store.ImportPeriod{
			Start: time.Date(2026, 11, 10, 0, 12, 0, 0, time.UTC),
			End:   time.Date(2026, 11, 10, 1, 3, 30, 250_000_000, time.UTC),
		},
	}, env.importOf(t, imp.ID).Report)

	hr := env.samples(t, "HKQuantityTypeIdentifierHeartRate")
	require.Len(t, hr, 1)
	require.Empty(t, hr[0].UUID, "the sample without uuid stays")
	require.Empty(t, env.samples(t, "HKCategoryTypeIdentifierSleepAnalysis"), "a sample sent and deleted in one payload ends up deleted")

	workouts = env.workouts(t)
	require.Len(t, workouts, 1)
	require.Equal(t, store.OriginXML, workouts[0].Origin, "a deletion removes the native workouts only")

	_, err = env.store.Workouts().GetRoute(ctx, env.user.ID, native.ID)
	require.ErrorIs(t, err, store.ErrNotFound)

	hrType := env.metricType(t, "HKQuantityTypeIdentifierHeartRate")
	sleepType := env.metricType(t, "HKCategoryTypeIdentifierSleepAnalysis")

	stats, err := env.store.Samples().Stats(ctx, env.user.ID)
	require.NoError(t, err)
	require.Equal(t, []store.SampleStats{{
		TypeID:  hrType.ID,
		FirstAt: time.Date(2026, 11, 10, 9, 0, 0, 0, time.UTC),
		LastAt:  time.Date(2026, 11, 10, 9, 0, 0, 0, time.UTC),
		Count:   1,
	}}, stats)

	sleep := ingest.DirtyRange{
		TypeID: sleepType.ID,
		From:   time.Date(2026, 11, 10, 0, 12, 0, 0, time.UTC),
		To:     time.Date(2026, 11, 10, 1, 3, 30, 250_000_000, time.UTC),
	}
	require.Equal(t, []ingest.DirtyRange{
		sleep,
		{TypeID: hrType.ID, From: time.Date(2026, 11, 10, 7, 0, 0, 0, time.UTC), To: time.Date(2026, 11, 10, 7, 0, 0, 0, time.UTC)},
		sleep,
	}, dirty.ranges)
}

// Given uuids that match no record, a uuid deleted twice included, when a native payload deletes
// them, then each counts as notFound in the total only, nothing is removed, and no block rule
// is read for them, as a batch of deletions holds no record to block.
func TestRun_DeletionOfAnUnknownUUIDCountsNotFound(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)
	ctx := t.Context()

	env.run(t, store.OriginNative, quantity(quantitySample()))

	blocks := &blockFake{}
	dirty := &dirtyFake{}
	imp := env.running(t, store.OriginNative)
	pipeline := env.pipeline(func(cfg *ingest.Config) { cfg.BlockRules, cfg.DirtyRanges = blocks, dirty })
	require.NoError(t, pipeline.Run(ctx, env.user.ID, imp.ID, recordsOf(
		deletion("5A4B3C2D-1E0F-4A9B-8C7D-6E5F4A3B2C1D"),
		deletion(quantitySample().UUID),
		deletion(quantitySample().UUID),
	)))

	require.Equal(t, store.ImportReport{
		Total: store.ImportCounters{Deleted: 1, NotFound: 2},
		Types: map[string]store.ImportCounters{"heart_rate": {Deleted: 1}},
	}, env.importOf(t, imp.ID).Report)
	require.Empty(t, blocks.reads)
	require.Len(t, dirty.ranges, 1, "only the removal records a dirty range")
}

// Given a sample and a workout of a uuid of another user, when a native payload of the user deletes
// that uuid, then nothing of the other user is removed, and the uuid counts as notFound.
func TestRun_DeletionNeverRemovesTheRecordsOfAnotherUser(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)
	ctx := t.Context()

	other, err := env.store.Users().Create(ctx, store.NewUser{Username: "bob", Role: store.RoleMember})
	require.NoError(t, err)

	theirs, err := env.store.Imports().Create(ctx, store.NewImport{UserID: other.ID, Origin: store.OriginNative})
	require.NoError(t, err)

	_, err = env.store.Imports().SetStatus(ctx, other.ID, theirs.ID, store.ImportRunning)
	require.NoError(t, err)

	w := workout()
	w.UUID = quantitySample().UUID
	require.NoError(t, env.pipeline().Run(ctx, other.ID, theirs.ID, recordsOf(quantity(quantitySample()), workoutRecord(w))))

	imp := env.run(t, store.OriginNative, deletion(quantitySample().UUID))
	require.Equal(t, store.ImportReport{Total: store.ImportCounters{NotFound: 1}}, imp.Report)

	samples, err := env.store.Samples().Stats(ctx, other.ID)
	require.NoError(t, err)
	require.Len(t, samples, 1)
	require.Equal(t, int64(1), samples[0].Count)

	workouts, err := env.store.Workouts().List(ctx, other.ID, store.WorkoutsQuery{
		From:  time.Date(1990, 1, 1, 0, 0, 0, 0, time.UTC),
		To:    time.Date(2100, 1, 1, 0, 0, 0, 0, time.UTC),
		Limit: 10,
	})
	require.NoError(t, err)
	require.Len(t, workouts, 1)
}

// Given records that their adapter found invalid while reading them, then each counts as invalid
// with its reason: a sample under the type key of a stored type, and in the total only without
// type or of a type not stored yet, which it does not create; a workout under the workouts; a
// deletion as invalid in the total only, never as received. A sample of an unsupported type counts
// as unsupported, as type mapping comes first.
func TestRun_RecordsThatTheAdapterFoundInvalid(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)

	invalid := func(of ingest.RecordKind, typ, reason string) ingest.Record {
		return ingest.Record{Invalid: &ingest.Invalid{Of: of, Type: typ, Reason: reason}}
	}

	imp := env.run(t, store.OriginNative,
		invalid(ingest.SampleRecord, "HKQuantityTypeIdentifierStepCount", "value is not a number"),
		invalid(ingest.SampleRecord, "", "type is missing"),
		invalid(ingest.WorkoutRecord, "", "uuid is missing"),
		invalid(ingest.DeletionRecord, "", "deletion is not a uuid"),
		invalid(ingest.SampleRecord, "HKQuantityTypeIdentifierSomethingNew", "unit is missing"),
		invalid(ingest.SampleRecord, "HKDataTypeIdentifierElectrocardiogram", "start is missing"),
	)

	require.Equal(t, store.ImportReport{
		Total: store.ImportCounters{Received: 5, Invalid: 5, Unsupported: 1},
		Types: map[string]store.ImportCounters{
			"step_count":                            {Received: 1, Invalid: 1},
			"HKDataTypeIdentifierElectrocardiogram": {Received: 1, Unsupported: 1},
		},
		Workouts: store.ImportCounters{Received: 1, Invalid: 1},
		Errors: []string{
			`record 0 (HKQuantityTypeIdentifierStepCount): value is not a number`,
			`record 1: type is missing`,
			`record 2 (workout): uuid is missing`,
			`record 3 (deletion): deletion is not a uuid`,
			`record 4 (HKQuantityTypeIdentifierSomethingNew): unit is missing`,
		},
	}, imp.Report)

	_, err := env.store.MetricTypes().GetByIdentifier(t.Context(), "HKQuantityTypeIdentifierSomethingNew")
	require.ErrorIs(t, err, store.ErrNotFound, "an invalid record creates no type")
}

// duplicatesOf returns the uuid of the kept workout that each stored workout of the user
// duplicates, by uuid, empty for a kept workout.
func (e *pipelineEnv) duplicatesOf(t *testing.T) map[string]string {
	t.Helper()

	all, err := e.store.Workouts().List(t.Context(), e.user.ID, store.WorkoutsQuery{
		From:           time.Date(1990, 1, 1, 0, 0, 0, 0, time.UTC),
		To:             time.Date(2100, 1, 1, 0, 0, 0, 0, time.UTC),
		Limit:          1000,
		WithDuplicates: true,
	})
	require.NoError(t, err)

	uuids := make(map[int64]string, len(all))
	for _, w := range all {
		uuids[w.ID] = w.ExternalID
	}

	duplicates := make(map[string]string, len(all))
	for _, w := range all {
		duplicates[w.ExternalID] = uuids[w.DuplicateOf]
	}

	return duplicates
}

// Given native runs of a watch, a phone and an app that overlap one another, when batches store,
// update and remove them, then the transaction of each batch evaluates again the duplicate groups
// that its workouts overlap, before and after an update: the run of the source of the highest
// rank is kept and the others point to it, and when the kept run is moved away or removed, the
// next one becomes kept. The workouts list leaves the duplicates out.
func TestRun_EvaluatesTheDuplicateGroupsOfTheWorkoutsOfEachBatch(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)
	pipeline := env.pipeline(func(cfg *ingest.Config) { cfg.Duplicates = workouts.NewDetector(env.activities) })

	runNative := func(records ...ingest.Record) {
		t.Helper()

		imp := env.running(t, store.OriginNative)
		require.NoError(t, pipeline.Run(t.Context(), env.user.ID, imp.ID, recordsOf(records...)))
	}

	watchRun := workout()

	phoneRun := workout()
	phoneRun.UUID = "2B4D6F8A-0C1E-4A3B-9D5F-7E9A1B3C5D7F"
	phoneRun.Source = store.SourceInfo{Name: "iPhone de Camille", DeviceModel: "iPhone"}
	phoneRun.Start, phoneRun.End, phoneRun.Route = "2026-11-10T18:02:00+01:00", "2026-11-10T18:33:00+01:00", nil

	appRun := workout()
	appRun.UUID = "5E7A9C1B-3D2F-4B6A-8C0E-1F3A5B7D9E2C"
	appRun.Source = store.SourceInfo{Name: "Strava", BundleID: "com.strava.stravaride"}
	appRun.Start, appRun.End, appRun.Route = "2026-11-10T18:01:00+01:00", "2026-11-10T18:32:00+01:00", nil

	runNative(workoutRecord(appRun), workoutRecord(phoneRun))
	require.Equal(t, map[string]string{phoneRun.UUID: "", appRun.UUID: phoneRun.UUID}, env.duplicatesOf(t))

	runNative(workoutRecord(watchRun))
	require.Equal(t, map[string]string{watchRun.UUID: "", phoneRun.UUID: watchRun.UUID, appRun.UUID: watchRun.UUID}, env.duplicatesOf(t))

	listed := env.workouts(t)
	require.Len(t, listed, 1, "the workouts list leaves the duplicates out")
	require.Equal(t, watchRun.UUID, listed[0].ExternalID)

	moved := watchRun
	moved.Start, moved.End, moved.Route, moved.Events = "2026-11-10T20:00:00+01:00", "2026-11-10T20:31:00+01:00", nil, nil
	runNative(workoutRecord(moved))
	require.Equal(t, map[string]string{watchRun.UUID: "", phoneRun.UUID: "", appRun.UUID: phoneRun.UUID}, env.duplicatesOf(t),
		"the duplicates of a kept run moved away are evaluated again")

	runNative(workoutRecord(watchRun))
	require.Equal(t, map[string]string{watchRun.UUID: "", phoneRun.UUID: watchRun.UUID, appRun.UUID: watchRun.UUID}, env.duplicatesOf(t))

	runNative(deletion(watchRun.UUID))
	require.Equal(t, map[string]string{phoneRun.UUID: "", appRun.UUID: phoneRun.UUID}, env.duplicatesOf(t),
		"removing the kept run makes the next one kept")
}

// Given records that their adapter found unsupported, such as the ActivitySummary elements of an
// XML export, when the pipeline runs, then each counts as received and unsupported under its
// identifier, among the records stored, and creates no type.
func TestRun_UnsupportedRecordsCountUnderTheirIdentifier(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)

	unsupported := func(identifier string) ingest.Record {
		return ingest.Record{Unsupported: &ingest.Unsupported{Identifier: identifier}}
	}

	imp := env.run(t, store.OriginXML,
		unsupported("ActivitySummary"),
		quantity(quantitySample()),
		unsupported("ActivitySummary"),
		unsupported("Audiogram"),
	)

	require.Equal(t, store.ImportReport{
		Total: store.ImportCounters{Received: 4, Inserted: 1, Unsupported: 3},
		Types: map[string]store.ImportCounters{
			"heart_rate":      {Received: 1, Inserted: 1},
			"ActivitySummary": {Received: 2, Unsupported: 2},
			"Audiogram":       {Received: 1, Unsupported: 1},
		},
		Period: store.ImportPeriod{
			Start: time.Date(2026, 11, 10, 7, 0, 0, 0, time.UTC),
			End:   time.Date(2026, 11, 10, 7, 0, 0, 0, time.UTC),
		},
	}, imp.Report)
	require.Len(t, env.samples(t, "HKQuantityTypeIdentifierHeartRate"), 1)

	_, err := env.store.MetricTypes().GetByIdentifier(t.Context(), "ActivitySummary")
	require.ErrorIs(t, err, store.ErrNotFound, "an unsupported record creates no type")
}

// Given records that carry the warning of their adapter, such as a workout whose route lost
// points, when the pipeline runs, then each one stored counts under warnings, with its message
// among the sample error messages, joined to the warnings of the pipeline. A record dropped as
// invalid counts as invalid only.
func TestRun_WarningOfARecordCountsWithItsMessage(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)

	warned := func(r ingest.Record, warning string) ingest.Record {
		r.Warning = warning

		return r
	}

	unknown := workout()
	unknown.UUID, unknown.ActivityType = "", "HKWorkoutActivityTypeSkyRunning"

	invalid := quantitySample()
	invalid.UUID, invalid.Unit = "", "kg"

	imp := env.run(t, store.OriginXML,
		warned(workoutRecord(workout()), "2 route points outside the workout are dropped"),
		warned(quantity(quantitySample()), "a detail is dropped"),
		warned(workoutRecord(unknown), "route file is missing"),
		warned(quantity(invalid), "a detail is dropped"),
	)

	require.Equal(t, store.ImportCounters{Received: 2, Inserted: 2, Warnings: 2}, imp.Report.Workouts)
	require.Equal(t, store.ImportCounters{Received: 2, Inserted: 1, Invalid: 1, Warnings: 1}, imp.Report.Types["heart_rate"])
	require.Equal(t, []string{
		"record 0 (workout): 2 route points outside the workout are dropped",
		"record 1 (HKQuantityTypeIdentifierHeartRate): a detail is dropped",
		`record 2 (workout): activity type "HKWorkoutActivityTypeSkyRunning" is not a known activity type, stored as other; route file is missing`,
		"record 3 (HKQuantityTypeIdentifierHeartRate): unit \"kg\" is not a unit of count/min",
	}, imp.Report.Errors)
}

// Given records that are valid, invalid or unsupported, then the report holds the first start and
// the last end of the valid ones as its period, in UTC, and the number of routes stored with a
// workout. A run that stores no route, its workout a duplicate of one that has a route already,
// counts none.
func TestRun_ReportHoldsThePeriodOfTheValidRecordsAndTheRoutesStored(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)

	early := quantitySample()
	early.UUID, early.Unit = "", "bpm"
	early.Start, early.End = "2026-11-01T08:00:00+01:00", "2026-11-01T08:00:00+01:00"

	late := quantitySample()
	late.UUID, late.Unit = "", "bpm"
	late.Start, late.End = "2026-11-10T23:00:00+01:00", "2026-11-10T23:00:00+01:00"

	ecg := quantitySample()
	ecg.UUID, ecg.Type = "", "HKDataTypeIdentifierElectrocardiogram"
	ecg.Start, ecg.End = "2026-11-12T08:00:00+01:00", "2026-11-12T08:00:00+01:00"

	records := []ingest.Record{
		quantity(early),
		quantity(quantitySample()),
		category(categorySample()),
		workoutRecord(workout()),
		quantity(late),
		quantity(ecg),
		deletion("5A4B3C2D-1E0F-4A9B-8C7D-6E5F4A3B2C1D"),
	}

	first := env.run(t, store.OriginNative, records...)
	require.Equal(t, store.ImportPeriod{
		Start: time.Date(2026, 11, 10, 0, 12, 0, 0, time.UTC),
		End:   time.Date(2026, 11, 10, 17, 31, 0, 0, time.UTC),
	}, first.Report.Period)
	require.Equal(t, int64(1), first.Report.Routes)

	second := env.run(t, store.OriginNative, records...)
	require.Equal(t, first.Report.Period, second.Report.Period, "duplicates are read, and count in the period")
	require.Zero(t, second.Report.Routes, "the route of the duplicate is stored already")

	none := env.run(t, store.OriginNative, quantity(early), quantity(ecg))
	require.Zero(t, none.Report.Period, "no valid record, no period")
	require.Zero(t, none.Report.Routes)
}

// Given a run stopped after a committed batch, then the period and the routes of the batches
// committed are saved with them, and the resumed run ends with those of an uninterrupted run.
func TestRun_SavesThePeriodAndTheRoutesWithEachBatch(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)
	imp := env.running(t, store.OriginNative)
	batches := func(cfg *ingest.Config) { cfg.BatchSize = 1 }

	records := []ingest.Record{workoutRecord(workout()), category(categorySample()), quantity(quantitySample())}

	err := env.pipeline(batches).Run(t.Context(), env.user.ID, imp.ID, failingAfter(recordsOf(records...), 2))
	require.ErrorIs(t, err, errSourceFailed)

	stopped := env.importOf(t, imp.ID)
	require.Equal(t, store.ImportPeriod{
		Start: time.Date(2026, 11, 10, 0, 12, 0, 0, time.UTC),
		End:   time.Date(2026, 11, 10, 17, 31, 0, 0, time.UTC),
	}, stopped.Report.Period)
	require.Equal(t, int64(1), stopped.Report.Routes)

	require.NoError(t, env.pipeline(batches).Run(t.Context(), env.user.ID, imp.ID, recordsOf(records...)))

	got := env.importOf(t, imp.ID)
	require.Equal(t, stopped.Report.Period, got.Report.Period)
	require.Equal(t, int64(1), got.Report.Routes)
}

// course is the source of the block rule tests that no rule targets, a third-party running app.
var course = store.SourceInfo{Name: "Course", BundleID: "com.example.course"}

// The identifiers of the types of the block rule tests.
const (
	heartRateType = "HKQuantityTypeIdentifierHeartRate"
	sleepType     = "HKCategoryTypeIdentifierSleepAnalysis"
	stepsType     = "HKQuantityTypeIdentifierStepCount"
)

// sourceOf returns the source of info of userID, resolved as a record of it would be.
func (e *pipelineEnv) sourceOf(t *testing.T, userID int64, info store.SourceInfo) store.Source {
	t.Helper()

	source, err := e.store.Sources().Resolve(t.Context(), userID, info, ingest.DetectKind(info), pipelineTime)
	require.NoError(t, err)

	return source
}

// createRule creates rule for userID, and returns it.
func (e *pipelineEnv) createRule(t *testing.T, userID int64, rule store.BlockRule) store.BlockRule {
	t.Helper()

	rule.UserID = userID

	created, err := e.store.BlockRules().Create(t.Context(), rule)
	require.NoError(t, err)

	return created
}

// blocked returns the blocked counts of rules, rules of userID, as stored now.
func (e *pipelineEnv) blocked(t *testing.T, userID int64, rules ...store.BlockRule) []int64 {
	t.Helper()

	var keys [][]byte

	for _, rule := range rules {
		if rule.Record != nil {
			keys = append(keys, rule.Record.NaturalKey)
		}
	}

	stored, err := e.store.BlockRules().ListForBatch(t.Context(), userID, keys)
	require.NoError(t, err)

	byID := make(map[int64]int64, len(stored))
	for _, rule := range stored {
		byID[rule.ID] = rule.Blocked
	}

	counts := make([]int64, 0, len(rules))

	for _, rule := range rules {
		count, ok := byID[rule.ID]
		require.True(t, ok, "rule %d is stored", rule.ID)

		counts = append(counts, count)
	}

	return counts
}

// runFor runs records through a default pipeline, in a new running import of origin of userID, and
// returns the import once the run is over.
func (e *pipelineEnv) runFor(t *testing.T, userID int64, origin store.Origin, records ...ingest.Record) store.Import {
	t.Helper()

	ctx := t.Context()

	imp, err := e.store.Imports().Create(ctx, store.NewImport{UserID: userID, Origin: origin})
	require.NoError(t, err)

	_, err = e.store.Imports().SetStatus(ctx, userID, imp.ID, store.ImportRunning)
	require.NoError(t, err)

	require.NoError(t, e.pipeline().Run(ctx, userID, imp.ID, recordsOf(records...)))

	got, err := e.store.Imports().Get(ctx, userID, imp.ID)
	require.NoError(t, err)

	return got
}

// typeRule returns a manual rule of the type of identifier, without time range.
func (e *pipelineEnv) typeRule(t *testing.T, identifier string) store.BlockRule {
	t.Helper()

	return store.BlockRule{Level: store.BlockType, TypeID: e.metricType(t, identifier).ID, Origin: store.BlockManual}
}

// sourceRule returns a manual rule of the source of info of userID, without time range.
func (e *pipelineEnv) sourceRule(t *testing.T, userID int64, info store.SourceInfo) store.BlockRule {
	t.Helper()

	return store.BlockRule{Level: store.BlockSource, SourceID: e.sourceOf(t, userID, info).ID, Origin: store.BlockManual}
}

// sampleRecordRule returns the record rule that a deletion of s creates.
func sampleRecordRule(s store.Sample, preAggregated bool) store.BlockRule {
	return store.BlockRule{
		Level:    store.BlockRecord,
		SourceID: s.SourceID,
		TypeID:   s.TypeID,
		Origin:   store.BlockDeletion,
		Record: &store.BlockedRecord{
			Kind:          store.RecordSample,
			NaturalKey:    s.NaturalKey,
			Start:         s.Start,
			End:           s.End,
			Value:         s.Value,
			Category:      s.Category,
			UUID:          s.UUID,
			Origin:        s.Origin,
			PreAggregated: preAggregated,
		},
	}
}

// workoutRecordRule returns the record rule that a deletion of w creates.
func workoutRecordRule(w store.Workout) store.BlockRule {
	return store.BlockRule{
		Level:    store.BlockRecord,
		SourceID: w.SourceID,
		Origin:   store.BlockDeletion,
		Record: &store.BlockedRecord{
			Kind:       store.RecordWorkout,
			NaturalKey: w.NaturalKey,
			Activity:   w.Activity,
			Start:      w.Start,
			End:        w.End,
			UUID:       w.ExternalID,
			Origin:     w.Origin,
		},
	}
}

// stepsPoint returns a pre-aggregated point of steps of the watch without uuid, as a summarized
// Health Auto Export payload gives it, of value.
func stepsPoint(value float64) ingest.Record {
	s := quantitySample()
	s.UUID, s.Type, s.Unit, s.Value, s.Metadata, s.PreAggregated = "", stepsType, "count", value, nil, true
	s.Start, s.End = "2026-11-10T09:00:00+01:00", "2026-11-10T10:00:00+01:00"

	return quantity(s)
}

// Given a type rule of the heart rate, when imports of each origin bring heart rates and a sleep
// sample, then none of the heart rates is stored, each counts as blocked under heart_rate and in
// total, and the sleep samples are stored.
func TestRun_ATypeRuleBlocksTheSamplesOfItsTypeFromEveryOrigin(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)
	rule := env.createRule(t, env.user.ID, env.typeRule(t, heartRateType))

	origins := []store.Origin{store.OriginXML, store.OriginHAE, store.OriginNative, store.OriginCLI}
	for i, origin := range origins {
		sleep := categorySample()
		sleep.UUID = fmt.Sprintf("C3A9F5D7-1E2B-4C8A-B6D4-5F7E9A1C3B%02d", i)

		imp := env.run(t, origin, quantity(quantitySample()), rawHeartRate(watch, "2026-11-10T08:05:00+01:00", 64), category(sleep))

		require.Equal(t, store.ImportCounters{Received: 2, Blocked: 2}, imp.Report.Types["heart_rate"], origin)
		require.Equal(t, store.ImportCounters{Received: 1, Inserted: 1}, imp.Report.Types["sleep_analysis"], origin)
		require.Equal(t, store.ImportCounters{Received: 3, Inserted: 1, Blocked: 2}, imp.Report.Total, origin)
	}

	require.Empty(t, env.samples(t, heartRateType))
	require.Len(t, env.samples(t, sleepType), len(origins))
	require.Equal(t, []int64{8}, env.blocked(t, env.user.ID, rule))
}

// Given a source rule of the watch, then the samples and the workouts of the watch are blocked, and
// those of another source are stored.
func TestRun_ASourceRuleBlocksTheSamplesAndTheWorkoutsOfItsSource(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)
	rule := env.createRule(t, env.user.ID, env.sourceRule(t, env.user.ID, watch))

	theirRun := workout()
	theirRun.UUID, theirRun.Source = "1B2C3D4E-5F60-4718-9A0B-C1D2E3F4A5B6", course

	imp := env.run(t, store.OriginNative,
		quantity(quantitySample()), category(categorySample()), workoutRecord(workout()),
		rawHeartRate(course, "2026-11-10T08:00:00+01:00", 70), workoutRecord(theirRun))

	require.Equal(t, store.ImportReport{
		Total: store.ImportCounters{Received: 5, Inserted: 2, Blocked: 3},
		Types: map[string]store.ImportCounters{
			"heart_rate":     {Received: 2, Inserted: 1, Blocked: 1},
			"sleep_analysis": {Received: 1, Blocked: 1},
		},
		Workouts: store.ImportCounters{Received: 2, Inserted: 1, Blocked: 1},
		Period:   imp.Report.Period,
		Routes:   1,
	}, imp.Report)

	courseID := env.sourceOf(t, env.user.ID, course).ID

	heartRates := env.samples(t, heartRateType)
	require.Len(t, heartRates, 1)
	require.Equal(t, courseID, heartRates[0].SourceID)
	require.Empty(t, env.samples(t, sleepType))

	runs := env.workouts(t)
	require.Len(t, runs, 1)
	require.Equal(t, courseID, runs[0].SourceID)

	require.Equal(t, []int64{3}, env.blocked(t, env.user.ID, rule))
}

// Given a source and type rule of the heart rate of the watch, then only the heart rates of the
// watch are blocked: its sleep and its workouts, and the heart rates of another source, are stored.
func TestRun_ASourceAndTypeRuleBlocksTheSamplesOfItsTypeFromItsSource(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)
	rule := env.createRule(t, env.user.ID, store.BlockRule{
		Level:    store.BlockSourceAndType,
		SourceID: env.sourceOf(t, env.user.ID, watch).ID,
		TypeID:   env.metricType(t, heartRateType).ID,
		Origin:   store.BlockManual,
	})

	imp := env.run(t, store.OriginNative,
		quantity(quantitySample()), category(categorySample()), workoutRecord(workout()),
		rawHeartRate(course, "2026-11-10T08:00:00+01:00", 70))

	require.Equal(t, store.ImportCounters{Received: 4, Inserted: 3, Blocked: 1}, imp.Report.Total)
	require.Equal(t, store.ImportCounters{Received: 2, Inserted: 1, Blocked: 1}, imp.Report.Types["heart_rate"])
	require.Equal(t, store.ImportCounters{Received: 1, Inserted: 1}, imp.Report.Workouts)

	heartRates := env.samples(t, heartRateType)
	require.Len(t, heartRates, 1)
	require.Equal(t, env.sourceOf(t, env.user.ID, course).ID, heartRates[0].SourceID)
	require.Len(t, env.samples(t, sleepType), 1)
	require.Len(t, env.workouts(t), 1)

	require.Equal(t, []int64{1}, env.blocked(t, env.user.ID, rule))
}

// Given a rule with a time range, then a record that starts at its from is blocked, one that starts
// at its to is stored, and a rule without one of its bounds matches every record on that side.
func TestRun_ARuleBlocksTheRecordsThatStartInItsTimeRange(t *testing.T) {
	t.Parallel()

	at := func(hour, minute int) time.Time { return time.Date(2026, 11, 10, hour, minute, 0, 0, time.UTC) }
	heartRateAt := func(start time.Time) ingest.Record { return rawHeartRate(watch, start.Format(time.RFC3339), 62) }
	run := workoutRecord(workout())
	longAgo := time.Date(2001, 1, 1, 0, 0, 0, 0, time.UTC)

	cases := []struct {
		name     string
		level    store.BlockLevel
		from, to time.Time
		record   ingest.Record
		blocked  bool
	}{
		{name: "sample at from", level: store.BlockType, from: at(7, 0), to: at(8, 0), record: heartRateAt(at(7, 0)), blocked: true},
		{name: "sample before to", level: store.BlockType, from: at(7, 0), to: at(8, 0), record: heartRateAt(at(7, 59)), blocked: true},
		{name: "sample at to", level: store.BlockType, from: at(7, 0), to: at(8, 0), record: heartRateAt(at(8, 0))},
		{name: "sample before from", level: store.BlockType, from: at(7, 0), to: at(8, 0), record: heartRateAt(at(6, 59))},
		{name: "sample long before a range without from", level: store.BlockType, to: at(8, 0), record: heartRateAt(longAgo), blocked: true},
		{name: "sample at to of a range without from", level: store.BlockType, to: at(8, 0), record: heartRateAt(at(8, 0))},
		{name: "sample long after a range without to", level: store.BlockType, from: at(7, 0), record: heartRateAt(at(19, 0)), blocked: true},
		{name: "sample before from of a range without to", level: store.BlockType, from: at(7, 0), record: heartRateAt(at(6, 0))},
		{name: "workout at from", level: store.BlockSource, from: at(17, 0), to: at(18, 0), record: run, blocked: true},
		{name: "workout at to", level: store.BlockSource, from: at(16, 0), to: at(17, 0), record: run},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			env := newPipelineEnv(t)

			rule := env.typeRule(t, heartRateType)
			if c.level == store.BlockSource {
				rule = env.sourceRule(t, env.user.ID, watch)
			}

			rule.From, rule.To = c.from, c.to
			env.createRule(t, env.user.ID, rule)

			want := store.ImportCounters{Received: 1, Inserted: 1}
			if c.blocked {
				want = store.ImportCounters{Received: 1, Blocked: 1}
			}

			imp := env.run(t, store.OriginNative, c.record)
			require.Equal(t, want, imp.Report.Total)
		})
	}
}

// Given a raw sample, a sample with a uuid, a pre-aggregated point, and a workout with and without
// external id, stored then removed with a record rule each, as a deletion does, when the same records
// are imported again, then each is dropped and counted as blocked, and none is stored. Given the
// point and the sample of the uuid sent again with another value, then they stay blocked.
func TestRun_ARecordRuleBlocksItsRecordWhenItIsImportedAgain(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)
	ctx := t.Context()

	withoutID := workout()
	withoutID.UUID, withoutID.Route = "", nil

	withUUID := func(value float64) ingest.Record {
		s := quantitySample()
		s.Value = value

		return quantity(s)
	}

	records := []ingest.Record{
		rawHeartRate(watch, "2026-11-10T08:05:00+01:00", 64),
		withUUID(62),
		stepsPoint(1200),
		workoutRecord(workout()),
		workoutRecord(withoutID),
	}

	first := env.run(t, store.OriginHAE, records...)
	require.Equal(t, store.ImportCounters{Received: 5, Inserted: 5}, first.Report.Total)

	var rules []store.BlockRule

	for _, s := range env.samples(t, heartRateType) {
		rules = append(rules, env.createRule(t, env.user.ID, sampleRecordRule(s, false)))
		_, err := env.store.Samples().DeleteByKey(ctx, env.user.ID, s.NaturalKey)
		require.NoError(t, err)
	}

	for _, s := range env.samples(t, stepsType) {
		rules = append(rules, env.createRule(t, env.user.ID, sampleRecordRule(s, true)))
		_, err := env.store.Samples().DeleteByKey(ctx, env.user.ID, s.NaturalKey)
		require.NoError(t, err)
	}

	for _, w := range env.workouts(t) {
		rules = append(rules, env.createRule(t, env.user.ID, workoutRecordRule(w)))
		_, err := env.store.Workouts().DeleteByKey(ctx, env.user.ID, w.NaturalKey)
		require.NoError(t, err)
	}

	require.Len(t, rules, 5)

	again := env.run(t, store.OriginHAE, records...)
	require.Equal(t, store.ImportCounters{Received: 5, Blocked: 5}, again.Report.Total)

	changed := env.run(t, store.OriginHAE, stepsPoint(1500), withUUID(70))
	require.Equal(t, store.ImportCounters{Received: 2, Blocked: 2}, changed.Report.Total)

	require.Empty(t, env.samples(t, heartRateType))
	require.Empty(t, env.samples(t, stepsType))
	require.Empty(t, env.workouts(t))

	// The heart rates come by start, the one of the uuid first, then the point and the workouts.
	require.Equal(t, []int64{2, 1, 2, 1, 1}, env.blocked(t, env.user.ID, rules...))
}

// errProgressFailed is the error of a store that fails to save the progress of an import.
var errProgressFailed = errors.New("save progress failed")

// failingProgress is a store whose transactions fail to save the progress of an import, so that a
// batch rolls back after its stages.
type failingProgress struct {
	store.Store
}

func (s failingProgress) WithTx(ctx context.Context, fn func(context.Context, store.Repositories) error) error {
	return s.Store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		return fn(ctx, failingProgressTx{Repositories: tx})
	})
}

type failingProgressTx struct {
	store.Repositories
}

func (tx failingProgressTx) Imports() store.ImportsRepository {
	return failingProgressImports{ImportsRepository: tx.Repositories.Imports()}
}

type failingProgressImports struct {
	store.ImportsRepository
}

func (failingProgressImports) SaveProgress(context.Context, int64, int64, store.ImportProgress) error {
	return errProgressFailed
}

// Given a type rule and a source rule that both match a heart rate, when a batch drops it and rolls
// back, then the counts of the rules stay as they were. When a batch drops it and commits, then the
// blocked count of each rule grows by one, and the report counts the record once.
func TestRun_ARecordThatTwoRulesMatchCountsUnderEachRuleAndOnceInTheReport(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)
	byType := env.createRule(t, env.user.ID, env.typeRule(t, heartRateType))
	bySource := env.createRule(t, env.user.ID, env.sourceRule(t, env.user.ID, watch))

	imp := env.running(t, store.OriginNative)
	failing := env.pipeline(func(cfg *ingest.Config) { cfg.Store = failingProgress{Store: env.store} })
	err := failing.Run(t.Context(), env.user.ID, imp.ID, recordsOf(quantity(quantitySample())))
	require.ErrorIs(t, err, errProgressFailed)
	require.Equal(t, []int64{0, 0}, env.blocked(t, env.user.ID, byType, bySource))

	got := env.run(t, store.OriginNative, quantity(quantitySample()))
	require.Equal(t, store.ImportCounters{Received: 1, Blocked: 1}, got.Report.Total)
	require.Equal(t, map[string]store.ImportCounters{"heart_rate": {Received: 1, Blocked: 1}}, got.Report.Types)
	require.Equal(t, []int64{1, 1}, env.blocked(t, env.user.ID, byType, bySource))
}

// Given a type rule, a source rule and a record rule of a heart rate of another user, when the user
// imports the same heart rate, then it is stored and the rules of the other user count nothing, while
// a rule of the user blocks the sleep of the user.
func TestRun_TheRulesOfAnotherUserNeverBlockTheRecordsOfTheUser(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)
	ctx := t.Context()

	other, err := env.store.Users().Create(ctx, store.NewUser{Username: "bob", Role: store.RoleMember})
	require.NoError(t, err)

	env.runFor(t, other.ID, store.OriginNative, quantity(quantitySample()))

	theirs, err := env.store.Samples().List(ctx, other.ID, store.SamplesQuery{
		TypeID: env.metricType(t, heartRateType).ID,
		From:   time.Date(1990, 1, 1, 0, 0, 0, 0, time.UTC),
		To:     time.Date(2100, 1, 1, 0, 0, 0, 0, time.UTC),
		Limit:  10,
	})
	require.NoError(t, err)
	require.Len(t, theirs, 1)

	rules := []store.BlockRule{
		env.createRule(t, other.ID, env.typeRule(t, heartRateType)),
		env.createRule(t, other.ID, env.sourceRule(t, other.ID, watch)),
		env.createRule(t, other.ID, sampleRecordRule(theirs[0], false)),
	}
	env.createRule(t, env.user.ID, env.typeRule(t, sleepType))

	imp := env.run(t, store.OriginNative, quantity(quantitySample()), workoutRecord(workout()), category(categorySample()))
	require.Equal(t, store.ImportCounters{Received: 3, Inserted: 2, Blocked: 1}, imp.Report.Total)
	require.Equal(t, store.ImportCounters{Received: 1, Inserted: 1}, imp.Report.Types["heart_rate"])
	require.Len(t, env.samples(t, heartRateType), 1)
	require.Equal(t, []int64{0, 0, 0}, env.blocked(t, other.ID, rules...))
}

// otherConnection returns a store of its own on the database of the environment, as the server has
// next to a CLI import, closed at the end of the test.
func (e *pipelineEnv) otherConnection(t *testing.T) store.Store {
	t.Helper()

	db, err := sqlite.Open(t.Context(), e.path)
	require.NoError(t, err)

	s := sqlite.New(db, clock.NewFake(pipelineTime))
	t.Cleanup(func() { require.NoError(t, s.Close(context.Background())) })

	return s
}

// Given a CLI import of batches of two heart rates, when another connection to the database, as the
// server next to the import, commits a type rule of the heart rate between its first and its second
// batch, then the second batch applies it, and the heart rates that the first batch stored stay.
func TestRun_ARuleCommittedByAnotherConnectionAppliesFromTheNextBatch(t *testing.T) {
	t.Parallel()

	env := newPipelineEnv(t)
	ctx := t.Context()
	server := env.otherConnection(t)
	imp := env.running(t, store.OriginCLI)

	var rule store.BlockRule

	records := heartRates(4)
	seq := func(yield func(ingest.Record, error) bool) {
		for i, r := range records {
			if i == 2 {
				require.Equal(t, int64(2), env.importOf(t, imp.ID).Position, "the first batch is committed")

				var err error

				rule, err = server.BlockRules().Create(ctx, store.BlockRule{
					UserID: env.user.ID,
					Level:  store.BlockType,
					TypeID: env.metricType(t, heartRateType).ID,
					Origin: store.BlockManual,
				})
				require.NoError(t, err)
			}

			r.Position = int64(i)
			if !yield(r, nil) {
				return
			}
		}
	}

	pipeline := env.pipeline(func(cfg *ingest.Config) { cfg.BatchSize = 2 })
	require.NoError(t, pipeline.Run(ctx, env.user.ID, imp.ID, seq))

	got := env.importOf(t, imp.ID)
	require.Equal(t, store.ImportCounters{Received: 4, Inserted: 2, Blocked: 2}, got.Report.Total)

	stored := env.samples(t, heartRateType)
	require.Len(t, stored, 2)
	require.Equal(t, time.Date(2026, 11, 10, 6, 59, 0, 0, time.UTC), stored[0].Start)
	require.Equal(t, time.Date(2026, 11, 10, 7, 0, 0, 0, time.UTC), stored[1].Start)
	require.Equal(t, []int64{2}, env.blocked(t, env.user.ID, rule))
}
