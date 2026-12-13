package healthautoexport_test

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/aggregate"
	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/store"
)

// metricsClient returns the client of a push of the metrics automation, whose automation-aggregation
// header is aggregation.
func metricsClient(aggregation string) map[string]string {
	return map[string]string{
		"name":           "Health Auto Export",
		"automationId":   "2B4D6F80-A1C3-4E5F-8789-0A1B2C3D4E5F",
		"automationName": "Verve metrics",
		"aggregation":    aggregation,
		"period":         "Since Last Sync",
	}
}

// pushMetrics pushes a payload of metrics, sent with the automation-aggregation header aggregation,
// runs its job, and returns the import once it ended.
func (e *jobEnv) pushMetrics(t *testing.T, aggregation, metrics string) store.Import {
	t.Helper()

	return e.pushPayload(t, aggregation, metricsPayload(metrics))
}

// pushPayload pushes payload, sent with the automation-aggregation header aggregation, runs its job,
// and returns the import once it ended.
func (e *jobEnv) pushPayload(t *testing.T, aggregation string, payload []byte) store.Import {
	t.Helper()

	imp, _ := e.push(t, payload, metricsClient(aggregation))
	e.tick(t.Context(), t)

	return e.importOf(t, imp.ID)
}

// samplesOf returns the samples of the user of the type of key, in time order.
func (e *jobEnv) samplesOf(t *testing.T, key string) []store.Sample {
	t.Helper()

	ctx := t.Context()

	mt, err := e.store.MetricTypes().GetByKey(ctx, key)
	require.NoError(t, err)

	samples, err := e.store.Samples().List(ctx, e.user.ID, store.SamplesQuery{
		TypeID: mt.ID,
		From:   time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC),
		To:     time.Date(2100, 1, 1, 0, 0, 0, 0, time.UTC),
		Limit:  1000,
	})
	require.NoError(t, err)

	return samples
}

// sourceOf returns the source of the user whose id is id.
func (e *jobEnv) sourceOf(t *testing.T, id int64) store.Source {
	t.Helper()

	source, err := e.store.Sources().Get(t.Context(), e.user.ID, id)
	require.NoError(t, err)

	return source
}

// sources returns the sources of the user.
func (e *jobEnv) sources(t *testing.T) []store.Source {
	t.Helper()

	sources, err := e.store.Sources().List(t.Context(), e.user.ID)
	require.NoError(t, err)

	return sources
}

// requireError requires that a sample error message of imp contains each of parts.
func requireError(t *testing.T, imp store.Import, parts ...string) {
	t.Helper()

	found := slices.ContainsFunc(imp.Report.Errors, func(message string) bool {
		for _, part := range parts {
			if !strings.Contains(message, part) {
				return false
			}
		}

		return true
	})
	require.True(t, found, "no sample error message contains %q: %q", parts, imp.Report.Errors)
}

// Given a request with automation-aggregation Hours, when it brings a step_count point dated 10:00,
// then it is a pre-aggregated sample from 10:00 to 11:00 on the source "Health Auto Export
// (summarized)", of kind aggregated, with the source of the point in its metadata. When the same
// hour comes again with a larger value, then the sample is updated, not duplicated.
func TestPipeline_SummarizedHour_IsUpdatedWhenItComesAgain(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)

	first := e.pushMetrics(t, "Hours", `{"name": "step_count", "units": "count", "data": [
	  {"date": "2026-11-30 10:00:00 +0100", "qty": 412, "source": "Apple Watch"}]}`)
	require.Equal(t, store.ImportCompleted, first.Status)
	require.Equal(t, store.ImportCounters{Received: 1, Inserted: 1}, first.Report.Total)

	samples := e.samplesOf(t, "step_count")
	require.Len(t, samples, 1)
	require.Equal(t, time.Date(2026, 11, 30, 9, 0, 0, 0, time.UTC), samples[0].Start)
	require.Equal(t, time.Date(2026, 11, 30, 10, 0, 0, 0, time.UTC), samples[0].End)
	require.Equal(t, 3600, samples[0].UTCOffset)
	require.InDelta(t, 412, samples[0].Value, 0)
	require.JSONEq(t, `{"source": "Apple Watch"}`, string(samples[0].Metadata))

	source := e.sourceOf(t, samples[0].SourceID)
	require.Equal(t, "Health Auto Export (summarized)", source.Name)
	require.Equal(t, store.SourceAggregated, source.Kind)

	again := e.pushMetrics(t, "Hours", `{"name": "step_count", "units": "count", "data": [
	  {"date": "2026-11-30 10:00:00 +0100", "qty": 530, "source": "Apple Watch"}]}`)
	require.Equal(t, store.ImportCounters{Received: 1, Updated: 1}, again.Report.Total)

	samples = e.samplesOf(t, "step_count")
	require.Len(t, samples, 1, "the hour is updated, not duplicated")
	require.InDelta(t, 530, samples[0].Value, 0)
	require.Equal(t, source.ID, samples[0].SourceID)
	require.Len(t, e.sources(t), 1)
}

// Given a summarized heart_rate point sent again with another average, minimum and maximum, then the
// point replaces its value, min and max.
func TestPipeline_SummarizedHeartRate_ReplacesItsMinAndMax(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)

	e.pushMetrics(t, "Hours", `{"name": "heart_rate", "units": "count/min", "data": [
	  {"date": "2026-11-30 10:00:00 +0100", "Min": 58, "Avg": 72.5, "Max": 121, "source": "Apple Watch"}]}`)
	again := e.pushMetrics(t, "Hours", `{"name": "heart_rate", "units": "bpm", "data": [
	  {"date": "2026-11-30 10:00:00 +0100", "Min": 55, "Avg": 70, "Max": 130, "source": "Apple Watch"}]}`)
	require.Equal(t, store.ImportCounters{Received: 1, Updated: 1}, again.Report.Total)

	samples := e.samplesOf(t, "heart_rate")
	require.Len(t, samples, 1)
	require.InDelta(t, 70, samples[0].Value, 0)
	require.Equal(t, new(55.0), samples[0].Min)
	require.Equal(t, new(130.0), samples[0].Max)
}

// Given an unsummarized request, then a point whose source is the name of a source of an XML import
// lands in that source, which keeps its kind, and a point without source lands in the source
// "Unknown (Health Auto Export)", whose kind is detected.
func TestPipeline_UnsummarizedPoint_LandsInTheXMLSourceOfItsName(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)

	watch, err := e.store.Sources().Resolve(t.Context(), e.user.ID,
		store.SourceInfo{Name: "Apple Watch", DeviceModel: "Watch", DeviceName: "Apple Watch"}, store.SourceWatch, jobTime.Add(-48*time.Hour))
	require.NoError(t, err)

	imp := e.pushMetrics(t, "Default", `{"name": "step_count", "units": "count", "data": [
	  {"date": "2026-11-30 10:02:11 +0100", "start": "2026-11-30 10:02:11 +0100", "end": "2026-11-30 10:09:43 +0100", "qty": 642, "source": "Apple Watch"},
	  {"date": "2026-11-30 10:15:00 +0100", "qty": 120}]}`)
	require.Equal(t, store.ImportCounters{Received: 2, Inserted: 2}, imp.Report.Total)

	samples := e.samplesOf(t, "step_count")
	require.Len(t, samples, 2)
	require.Equal(t, watch.ID, samples[0].SourceID)
	require.Equal(t, time.Date(2026, 11, 30, 9, 2, 11, 0, time.UTC), samples[0].Start)
	require.Equal(t, time.Date(2026, 11, 30, 9, 9, 43, 0, time.UTC), samples[0].End)
	require.Equal(t, store.SourceWatch, e.sourceOf(t, watch.ID).Kind)

	unknown := e.sourceOf(t, samples[1].SourceID)
	require.Equal(t, "Unknown (Health Auto Export)", unknown.Name)
	require.Equal(t, store.SourceUnknown, unknown.Kind)
	require.Equal(t, samples[1].Start, samples[1].End, "a point with date only is an instant")
	require.Len(t, e.sources(t), 2)
}

// Given a metric name that the catalog does not list, then each of its points counts as unsupported
// under the name as received, with a sample error message that names it, and no type is created.
// Given a point of another shape, such as sexual_activity, then it is invalid, with a sample error
// message that names the metric.
func TestPipeline_UnlistedNameAndOtherShape_StoreNothing(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)

	before, err := e.store.MetricTypes().List(t.Context())
	require.NoError(t, err)

	imp := e.pushMetrics(t, "Hours", `{"name": "new_metric", "units": "count", "data": [
	  {"date": "2026-11-30 10:00:00 +0100", "qty": 1, "source": "Apple Watch"},
	  {"date": "2026-11-30 11:00:00 +0100", "qty": 1, "source": "Apple Watch"}]},
	  {"name": "sexual_activity", "units": "count", "data": [
	  {"date": "2026-11-30 00:00:00 +0100", "Unspecified": 0, "Protection Used": 1, "Protection Not Used": 0}]}`)

	require.Equal(t, store.ImportCompleted, imp.Status)
	require.Equal(t, store.ImportCounters{Received: 3, Unsupported: 2, Invalid: 1}, imp.Report.Total)
	require.Equal(t, map[string]store.ImportCounters{
		"new_metric":      {Received: 2, Unsupported: 2},
		"sexual_activity": {Received: 1, Invalid: 1},
	}, imp.Report.Types)
	requireError(t, imp, "(new_metric)", "the catalog lists no type for this metric name")
	requireError(t, imp, "sexual_activity", "has a shape that Verve does not read")

	after, err := e.store.MetricTypes().List(t.Context())
	require.NoError(t, err)
	require.Equal(t, before, after, "no type is created")
}

// Given a request whose automation-aggregation names no grouping, such as Fortnights, when its job
// runs, then the import fails without retry, with a sample error message that names it, before
// storing anything.
func TestPipeline_UnknownGrouping_FailsWithoutRetry(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)

	imp, queued := e.push(t, metricsPayload(`{"name": "step_count", "units": "count", "data": [
	  {"date": "2026-11-30 10:00:00 +0100", "qty": 412}]}`), metricsClient("Fortnights"))
	e.tick(t.Context(), t)

	got := e.importOf(t, imp.ID)
	require.Equal(t, store.ImportFailed, got.Status)
	require.Len(t, got.Report.Errors, 1)
	require.Contains(t, got.Report.Errors[0], `"Fortnights"`)
	require.Contains(t, got.Report.Errors[0], "Time Grouping", "the message tells what to change in the automation")
	require.Zero(t, got.Report.Total)
	require.Empty(t, e.samplesOf(t, "step_count"))
	e.requireInboxFile(t, got, true)

	job := e.jobOf(t, queued.ID)
	require.Equal(t, store.JobFailed, job.Status, "the job is not retried")
	require.Equal(t, int64(1), job.Attempts)
	e.requireIdle(t)
}

// Given a Days point on the day that changes to daylight saving time, then it lasts 23 hours in the
// time zone of the user, Europe/Paris, and 24 hours for a user without time zone, whose days are
// those of UTC.
func TestPipeline_CalendarGrouping_FollowsTheTimeZoneOfTheUser(t *testing.T) {
	t.Parallel()

	const metric = `{"name": "step_count", "units": "count", "data": [{"date": "2026-03-29 00:00:00 +0100", "qty": 8412}]}`

	for timezone, length := range map[string]time.Duration{"Europe/Paris": 23 * time.Hour, "": 24 * time.Hour} {
		t.Run(timezone, func(t *testing.T) {
			t.Parallel()

			e := newJobEnv(t)

			if timezone != "" {
				_, err := e.store.Preferences().Set(t.Context(), e.user.ID, store.Preferences{Timezone: timezone})
				require.NoError(t, err)
			}

			imp := e.pushMetrics(t, "Days", metric)
			require.Equal(t, store.ImportCounters{Received: 1, Inserted: 1}, imp.Report.Total)

			samples := e.samplesOf(t, "step_count")
			require.Len(t, samples, 1)
			require.Equal(t, time.Date(2026, 3, 28, 23, 0, 0, 0, time.UTC), samples[0].Start)
			require.Equal(t, length, samples[0].End.Sub(samples[0].Start))
		})
	}
}

// Given units, then bpm, mph and kmph are stored as count/min, mi/hr and km/hr converted to the unit
// of their type, a % value of 97 is stored as 0.97, and an unknown unit is invalid.
func TestPipeline_Units_AreReadAsHealthKitWritesThem(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)

	imp := e.pushMetrics(t, "Default", `
	  {"name": "heart_rate", "units": "bpm", "data": [{"date": "2026-11-30 10:00:00 +0100", "Min": 72, "Avg": 72, "Max": 72}]},
	  {"name": "walking_speed", "units": "mph", "data": [{"date": "2026-11-30 10:00:00 +0100", "qty": 3}]},
	  {"name": "walking_speed", "units": "kmph", "data": [{"date": "2026-11-30 11:00:00 +0100", "qty": 3.6}]},
	  {"name": "blood_oxygen_saturation", "units": "%", "data": [{"date": "2026-11-30 03:00:00 +0100", "qty": 97}]},
	  {"name": "dietary_water", "units": "furlong", "data": [{"date": "2026-11-30 09:00:00 +0100", "qty": 0.25}]}`)

	require.Equal(t, store.ImportCounters{Received: 5, Inserted: 4, Invalid: 1}, imp.Report.Total)
	require.Equal(t, store.ImportCounters{Received: 1, Invalid: 1}, imp.Report.Types["dietary_water"])

	heartRate := e.samplesOf(t, "heart_rate")
	require.Len(t, heartRate, 1)
	require.InDelta(t, 72, heartRate[0].Value, 0)

	speeds := e.samplesOf(t, "walking_speed")
	require.Len(t, speeds, 2)
	require.InDelta(t, 3*1609.344/3600, speeds[0].Value, 1e-9)
	require.InDelta(t, 1, speeds[1].Value, 1e-9)

	oxygen := e.samplesOf(t, "oxygen_saturation")
	require.Len(t, oxygen, 1)
	require.InDelta(t, 0.97, oxygen[0].Value, 1e-9)
}

// Given summarized sleep, whatever the header, then each entry counts as unsupported under
// sleep_analysis, with a sample error message that tells to turn Summarize Data off in the sleep
// automation. Given summarized handwashing, then it counts as unsupported under its name.
func TestPipeline_SummarizedSleepAndEvents_AreUnsupportedWithAMessage(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)

	sleep := e.pushPayload(t, "Days", fixture(t, "sleep-summarized.json"))
	require.Equal(t, store.ImportCompleted, sleep.Status)
	require.Equal(t, map[string]store.ImportCounters{"sleep_analysis": {Received: 2, Unsupported: 2}}, sleep.Report.Types)
	requireError(t, sleep, "(sleep_analysis)", "turn Summarize Data off in the sleep automation")

	handwashing := e.pushMetrics(t, "Hours", `{"name": "handwashing", "units": "s", "data": [
	  {"date": "2026-11-30 12:00:00 +0100", "qty": 24, "value": "Completed", "source": "Apple Watch"}]}`)
	require.Equal(t, map[string]store.ImportCounters{"handwashing": {Received: 1, Unsupported: 1}}, handwashing.Report.Types)
	requireError(t, handwashing, "(handwashing)", "average")
}

// Given unsummarized sleep, handwashing and toothbrushing, then they are stored as category samples
// of their values, an event with the value of the app in its metadata.
func TestPipeline_UnsummarizedSleepAndEvents_AreCategorySamples(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)

	sleep := e.pushPayload(t, "Default", fixture(t, "sleep-unsummarized.json"))
	require.Equal(t, store.ImportCounters{Received: 8, Inserted: 7, Invalid: 1}, sleep.Report.Total)

	values := make([]string, 0, 7)
	for _, s := range e.samplesOf(t, "sleep_analysis") {
		values = append(values, s.Category)
	}

	require.Equal(t, []string{
		"in_bed", "asleep_core", "asleep_deep", "asleep_rem", "awake", "asleep_unspecified", "asleep_unspecified",
	}, values)

	e.pushMetrics(t, "Default", `{"name": "handwashing", "units": "s", "data": [
	  {"date": "2026-11-30 12:00:00 +0100", "start": "2026-11-30 12:00:00 +0100", "end": "2026-11-30 12:00:25 +0100", "qty": 25, "value": "Completed", "source": "Apple Watch"}]}`)

	events := e.samplesOf(t, "handwashing_event")
	require.Len(t, events, 1)
	require.Equal(t, "not_applicable", events[0].Category)
	require.Equal(t, 25*time.Second, events[0].End.Sub(events[0].Start))
	require.JSONEq(t, `{"value": "Completed"}`, string(events[0].Metadata))
}

// Given the metric fixtures of testdata, each sent with its automation-aggregation header, when their
// job runs, then each completes with the counters of its records.
func TestPipeline_MetricFixtures_ImportWithTheirCounters(t *testing.T) {
	t.Parallel()

	tests := map[string]store.ImportCounters{
		"metrics-summarized.json":   {Received: 16, Inserted: 9, Invalid: 5, Unsupported: 2},
		"metrics-unsummarized.json": {Received: 12, Inserted: 11, Invalid: 1},
		"sleep-unsummarized.json":   {Received: 8, Inserted: 7, Invalid: 1},
		"sleep-summarized.json":     {Received: 2, Unsupported: 2},
	}

	for name, want := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			e := newJobEnv(t)

			aggregation, ok := fixtureAggregations[name]
			if !ok {
				aggregation = "Default"
			}

			imp := e.pushPayload(t, aggregation, fixture(t, name))
			require.Equal(t, store.ImportCompleted, imp.Status)
			require.Equal(t, want, imp.Report.Total, "%q", imp.Report.Errors)

			again := e.pushPayload(t, aggregation, fixture(t, name))
			require.Zero(t, again.Report.Total.Inserted, "a payload sent again inserts nothing")
		})
	}
}

// Given an unsummarized blood glucose point with mealTime, then its sample keeps mealTime in its
// metadata.
func TestPipeline_BloodGlucose_KeepsMealTimeInMetadata(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)

	e.pushMetrics(t, "Default", `{"name": "blood_glucose", "units": "mg/dL", "data": [
	  {"date": "2026-11-30 13:30:00 +0100", "qty": 132, "mealTime": "After Meal", "source": "Glucose Buddy"}]}`)

	samples := e.samplesOf(t, "blood_glucose")
	require.Len(t, samples, 1)

	var metadata map[string]string
	require.NoError(t, json.Unmarshal(samples[0].Metadata, &metadata))
	require.Equal(t, map[string]string{"mealTime": "After Meal"}, metadata)
}

// importXML runs records through the pipeline in a running XML import of the user, as the import of
// an export of the Health app stores them, and returns the import once the run is over.
func (e *jobEnv) importXML(t *testing.T, records []ingest.Record) store.Import {
	t.Helper()

	ctx := t.Context()

	imp, err := e.store.Imports().Create(ctx, store.NewImport{UserID: e.user.ID, Origin: store.OriginXML})
	require.NoError(t, err)

	_, err = e.store.Imports().SetStatus(ctx, e.user.ID, imp.ID, store.ImportRunning)
	require.NoError(t, err)

	require.NoError(t, e.hook.pipeline.Run(ctx, e.user.ID, imp.ID, func(yield func(ingest.Record, error) bool) {
		for _, r := range records {
			if !yield(r, nil) {
				return
			}
		}
	}))

	return e.importOf(t, imp.ID)
}

// Given the steps of a day from an XML import of a watch and the summarized hourly step_count of the
// same day from Health Auto Export, when the aggregates are recomputed, then the daily step
// aggregate equals the Health Auto Export total, since the aggregated source wins each hour, and
// each hour counts once.
func TestPipeline_XMLStepsAndSummarizedSteps_CountTheDayOnce(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	e := newJobEnv(t)

	_, err := e.store.Preferences().Set(ctx, e.user.ID, store.Preferences{Timezone: "Europe/Paris"})
	require.NoError(t, err)

	watch := store.SourceInfo{Name: "Apple Watch", DeviceModel: "Watch", DeviceName: "Apple Watch"}
	steps := func(position int64, start, end string, value float64) ingest.Record {
		return ingest.Record{Position: position, Quantity: &ingest.QuantitySample{
			Type: stepCount, Start: start, End: end, Value: value, Unit: "count", Source: watch,
		}}
	}

	xml := e.importXML(t, []ingest.Record{
		steps(0, "2026-11-30T10:02:11+01:00", "2026-11-30T10:09:43+01:00", 642),
		steps(1, "2026-11-30T10:15:00+01:00", "2026-11-30T10:20:00+01:00", 120),
		steps(2, "2026-11-30T11:05:00+01:00", "2026-11-30T11:30:00+01:00", 900),
		steps(3, "2026-11-30T14:00:00+01:00", "2026-11-30T14:10:00+01:00", 300),
	})
	require.Equal(t, store.ImportCounters{Received: 4, Inserted: 4}, xml.Report.Total)

	hae := e.pushMetrics(t, "Hours", `{"name": "step_count", "units": "count", "data": [
	  {"date": "2026-11-30 10:00:00 +0100", "qty": 800, "source": "Apple Watch"},
	  {"date": "2026-11-30 11:00:00 +0100", "qty": 950, "source": "Apple Watch"},
	  {"date": "2026-11-30 14:00:00 +0100", "qty": 310, "source": "Apple Watch"},
	  {"date": "2026-11-30 15:00:00 +0100", "qty": 50}]}`)
	require.Equal(t, store.ImportCounters{Received: 4, Inserted: 4}, hae.Report.Total)

	require.NoError(t, e.store.Aggregates().RecordAllDirty(ctx, e.user.ID))
	require.NoError(t, aggregate.Recompute(ctx, e.store, e.user.ID))

	mt, err := e.store.MetricTypes().GetByKey(ctx, "step_count")
	require.NoError(t, err)

	days, err := e.store.Aggregates().ListDaily(ctx, e.user.ID, mt.ID,
		time.Date(2026, 11, 29, 0, 0, 0, 0, time.UTC), time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC))
	require.NoError(t, err)
	require.Len(t, days, 1)
	require.Equal(t, time.Date(2026, 11, 29, 23, 0, 0, 0, time.UTC), days[0].Start, "the local day of Paris")
	require.InDelta(t, 800+950+310+50, days[0].Sum, 1e-9, "the Health Auto Export total, not %v steps of the watch next to it", 642+120+900+300)
}

// workoutsOf returns the workouts of the user, with their duplicates when withDuplicates is true, most
// recent first.
func (e *jobEnv) workoutsOf(t *testing.T, withDuplicates bool) []store.Workout {
	t.Helper()

	list, err := e.store.Workouts().List(t.Context(), e.user.ID, store.WorkoutsQuery{
		From:           time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC),
		To:             time.Date(2100, 1, 1, 0, 0, 0, 0, time.UTC),
		Limit:          100,
		WithDuplicates: withDuplicates,
	})
	require.NoError(t, err)

	return list
}

// workoutOf returns the workout of the user whose external id is id.
func (e *jobEnv) workoutOf(t *testing.T, id string) store.Workout {
	t.Helper()

	for _, w := range e.workoutsOf(t, true) {
		if w.ExternalID == id {
			return w
		}
	}

	require.Failf(t, "workout not found", "no workout has the external id %s", id)

	return store.Workout{}
}

// Given the workouts fixture, when its job runs, then its workouts are stored with their fields in
// canonical units, the one whose name the catalog does not list as other with a warning, the run
// with its route, and the points of the discrete series on the source of their workout, while the
// cumulative series store and count nothing.
func TestPipeline_WorkoutsFixture_StoresWorkoutsRoutesAndSeries(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	e := newJobEnv(t)

	imp := e.pushPayload(t, "Default", fixture(t, "workouts.json"))

	require.Equal(t, store.ImportCompleted, imp.Status)
	require.Equal(t, store.ImportCounters{Received: 5, Inserted: 5, Warnings: 1}, imp.Report.Workouts)
	require.Equal(t, int64(1), imp.Report.Routes)
	require.Equal(t, map[string]store.ImportCounters{
		"heart_rate":      {Received: 4, Inserted: 4},
		"cycling_cadence": {Received: 2, Inserted: 2},
		"cycling_power":   {Received: 1, Inserted: 1},
		"cycling_speed":   {Received: 1, Inserted: 1},
	}, imp.Report.Types, "the cumulative series count nowhere")
	requireError(t, imp, "Kite Flying", "stored as other")

	run := e.workoutOf(t, "8C1F0E52-6B7A-4D3E-9F21-0A5B6C7D8E91")
	require.Equal(t, store.OriginHAE, run.Origin)
	require.Equal(t, "running", run.Activity)
	require.Equal(t, time.Date(2026, 11, 29, 6, 30, 0, 0, time.UTC), run.Start)
	require.Equal(t, time.Date(2026, 11, 29, 7, 12, 30, 0, time.UTC), run.End)
	require.Equal(t, 3600, run.UTCOffset)
	require.InDelta(t, 2550, run.Duration, 1e-9)
	require.InDelta(t, 7420, *run.Distance, 1e-9)
	require.InDelta(t, 148, *run.AvgHeartRate, 1e-9)
	require.InDelta(t, 171, *run.MaxHeartRate, 1e-9)
	require.Equal(t, store.LocationOutdoor, run.LocationType)
	require.Equal(t, new(false), run.Indoor)
	require.Nil(t, run.Events)
	require.JSONEq(t, `{"HKTimeZone": "Europe/Paris", "customField": {"label": "Shoes", "quantity": 2},
	  "HKWeatherTemperature": "6.5 degC", "HKWeatherHumidity": "8100 %", "HKAverageMETs": "10.2 kcal/hr·kg"}`,
		string(run.Metadata))

	watch := e.sourceOf(t, run.SourceID)
	require.Equal(t, "Apple Watch", watch.Name)
	require.Equal(t, "com.apple.health.4E2D9A10-5B3C-4F6E-8A7D-1C2B3A4F5E6D", watch.BundleID)

	route, err := e.store.Workouts().GetRoute(ctx, e.user.ID, run.ID)
	require.NoError(t, err)
	require.Equal(t, 2, route.PointCount)

	cycling := e.workoutOf(t, "3A7E9C14-2D6B-4F80-B5C1-7E9A0D2F4B63")
	require.InDelta(t, 18.6*1609.344, *cycling.Distance, 1e-6)
	require.InDelta(t, 1020*0.3048, *cycling.ElevationGain, 1e-9)

	swim := e.workoutOf(t, "D04B6E28-9A1C-4E37-8F52-6C3B1A0E9D74")
	require.Equal(t, store.LocationPool, swim.LocationType)
	require.Equal(t, unknownSourceName, e.sourceOf(t, swim.SourceID).Name)

	require.Equal(t, "traditional_strength_training", e.workoutOf(t, "0C5D9E21-7B3A-4D88-A1F6-93E2B4C7D510").Activity)
	require.Equal(t, "other", e.workoutOf(t, "5F8A2B70-C3D1-4E96-A0B7-2D4E6F8A1C35").Activity)

	heartRates := e.samplesOf(t, "heart_rate")
	require.Len(t, heartRates, 4)

	for _, s := range heartRates {
		require.Equal(t, run.SourceID, s.SourceID, "on the source of the workout")
		require.Equal(t, s.Start, s.End, "an instant")
		require.NotNil(t, s.Min)
		require.NotNil(t, s.Max)
	}

	require.Equal(t, time.Date(2026, 11, 29, 6, 30, 0, 0, time.UTC), heartRates[0].Start)
	require.InDelta(t, 104, heartRates[0].Value, 1e-9)
	require.InDelta(t, 96, *heartRates[0].Min, 1e-9)
	require.InDelta(t, 112, *heartRates[0].Max, 1e-9)

	speeds := e.samplesOf(t, "cycling_speed")
	require.Len(t, speeds, 1)
	require.InDelta(t, 17.4*1609.344/3600, speeds[0].Value, 1e-9, "mph is read as mi/hr")

	for _, key := range []string{"step_count", "active_energy_burned", "basal_energy_burned", "distance_walking_running",
		"distance_cycling", "distance_swimming", "swimming_stroke_count"} {
		require.Empty(t, e.samplesOf(t, key), "the series of %s is not stored", key)
	}
}

// rerunWorkout is a run with a route and heart rate whose total energy is totalEnergy, and whose route
// is left out unless withRoute is true.
func rerunWorkout(totalEnergy string, withRoute bool) []byte {
	fields := `"totalEnergy": {"qty": ` + totalEnergy + `, "units": "kcal"},
	  "heartRateData": [{"date": "2026-11-29 07:30:00 +0100", "Min": 96, "Avg": 104, "Max": 112, "units": "bpm"}]`
	if withRoute {
		fields += `, "route": [
		  {"latitude": 45.0001, "longitude": 5.0001, "timestamp": "2026-11-29 07:30:00 +0100"},
		  {"latitude": 45.0002, "longitude": 5.0004, "timestamp": "2026-11-29 07:30:10 +0100"}]`
	}

	return workoutsPayload(runWorkout(fields))
}

// Given a workout stored with its route, when the same workout is sent again, then it counts as a
// duplicate and nothing of it is rewritten, its import id included, while its heart rate point,
// pre-aggregated, is replaced and counts as updated (dedup FR-1). When it is sent again with a
// changed field, then it is updated in place, and its route stays attached, even when the new
// request leaves the route out.
func TestPipeline_WorkoutSentAgain_IsADuplicateOrUpdatedWithItsRoute(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	e := newJobEnv(t)

	first := e.pushPayload(t, "Default", rerunWorkout("598.1", true))
	require.Equal(t, store.ImportCounters{Received: 1, Inserted: 1}, first.Report.Workouts)
	require.Equal(t, int64(1), first.Report.Routes)

	stored := e.workoutsOf(t, true)
	require.Len(t, stored, 1)

	again := e.pushPayload(t, "Default", rerunWorkout("598.1", true))
	require.Equal(t, store.ImportCompleted, again.Status)
	require.Equal(t, store.ImportCounters{Received: 1, Duplicates: 1}, again.Report.Workouts)
	require.Zero(t, again.Report.Routes, "the route is not stored again")
	require.Equal(t, stored, e.workoutsOf(t, true), "nothing is rewritten")
	require.Equal(t, map[string]store.ImportCounters{"heart_rate": {Received: 1, Updated: 1}}, again.Report.Types,
		"a pre-aggregated point sent again is replaced, and always counts as updated (dedup FR-1)")
	require.Len(t, e.samplesOf(t, "heart_rate"), 1, "the heart rate point is not stored twice")

	changed := e.pushPayload(t, "Default", rerunWorkout("612.4", false))
	require.Equal(t, store.ImportCounters{Received: 1, Updated: 1}, changed.Report.Workouts)

	updated := e.workoutsOf(t, true)
	require.Len(t, updated, 1)
	require.Equal(t, stored[0].ID, updated[0].ID, "updated in place")
	require.InDelta(t, 612.4, *updated[0].TotalEnergy, 1e-9)
	require.Equal(t, changed.ID, updated[0].ImportID)

	route, err := e.store.Workouts().GetRoute(ctx, e.user.ID, updated[0].ID)
	require.NoError(t, err, "the route stays attached")
	require.Equal(t, 2, route.PointCount)
}

// Given a run imported from the XML export of a watch, when the same run comes from Health Auto
// Export under the name of the watch, then both land in the same source and are flagged as
// duplicates: the one with a route is kept, or else the one imported first, so that the list of
// workouts counts the run once.
func TestPipeline_XMLRunAndHAERun_AreDuplicatesOfOneSource(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name      string
		withRoute bool
		kept      store.Origin
	}{
		{name: "Health Auto Export run with a route", withRoute: true, kept: store.OriginHAE},
		{name: "Health Auto Export run without route", withRoute: false, kept: store.OriginXML},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			e := newJobEnv(t)

			xml := e.importXML(t, []ingest.Record{{Workout: &ingest.Workout{
				ActivityType: "HKWorkoutActivityTypeRunning",
				Start:        "2026-11-29T07:30:00+01:00",
				End:          "2026-11-29T08:12:30+01:00",
				Duration:     &ingest.Quantity{Value: 42.5, Unit: "min"},
				Totals:       ingest.WorkoutTotals{Distance: &ingest.Quantity{Value: 7.42, Unit: "km"}},
				Indoor:       new(false),
				Source: store.SourceInfo{
					Name: "Apple Watch de Camille", DeviceModel: "Watch", DeviceName: "Apple Watch", Manufacturer: "Apple Inc.",
				},
				Metadata: json.RawMessage(`{"HKIndoorWorkout": "0"}`),
			}}})
			require.Equal(t, store.ImportCounters{Received: 1, Inserted: 1}, xml.Report.Workouts)

			route := ""
			if tt.withRoute {
				route = `, "route": [{"latitude": 45.0001, "longitude": 5.0001, "timestamp": "2026-11-29 07:30:00 +0100"}]`
			}

			hae := e.pushPayload(t, "Default", workoutsPayload(`{"id": "8C1F0E52-6B7A-4D3E-9F21-0A5B6C7D8EA0",
			  "name": "Outdoor Run", "start": "2026-11-29 07:30:00 +0100", "end": "2026-11-29 08:12:30 +0100",
			  "duration": 2550, "location": "Outdoor", "isIndoor": false, "distance": {"qty": 7.42, "units": "km"},
			  "source": {"name": "Apple Watch de Camille", "identifier": "com.apple.health.4E2D9A10-5B3C-4F6E-8A7D-1C2B3A4F5E6D"}`+
				route+`}`))
			require.Equal(t, store.ImportCounters{Received: 1, Inserted: 1}, hae.Report.Workouts)

			all := e.workoutsOf(t, true)
			require.Len(t, all, 2)
			require.Equal(t, all[0].SourceID, all[1].SourceID, "both land in the source of the watch")
			require.Len(t, e.sources(t), 1)

			listed := e.workoutsOf(t, false)
			require.Len(t, listed, 1, "the run counts once")
			require.Equal(t, tt.kept, listed[0].Origin)
			require.Zero(t, listed[0].DuplicateOf)

			for _, w := range all {
				if w.ID != listed[0].ID {
					require.Equal(t, listed[0].ID, w.DuplicateOf, "the other run duplicates the kept one")
				}
			}
		})
	}
}

// Given the events fixture, when its job runs, then the symptoms, cycle tracking items and heart rate
// notifications are category samples of their types, the readings of a notification are not stored,
// and the names that the catalog does not list count as unsupported under their name with a sample
// error message that names it.
func TestPipeline_Events_AreCategorySamplesOfTheirTypes(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)
	imp := e.pushPayload(t, "Default", fixture(t, "events.json"))

	require.Equal(t, store.ImportCompleted, imp.Status)
	require.Equal(t, store.ImportCounters{Received: 17, Inserted: 10, Invalid: 4, Unsupported: 3}, imp.Report.Total, "%q", imp.Report.Errors)
	require.Equal(t, store.ImportCounters{Received: 1, Unsupported: 1}, imp.Report.Types["Teleportation Sickness"])
	require.Equal(t, store.ImportCounters{Received: 1, Unsupported: 1}, imp.Report.Types["Basal Moon Phase"])
	require.Equal(t, store.ImportCounters{Received: 1, Unsupported: 1}, imp.Report.Types["future_heart_notification"])
	requireError(t, imp, "Teleportation Sickness")

	flow := e.samplesOf(t, "menstrual_flow")
	require.Len(t, flow, 3)
	require.Equal(t, []string{"heavy", "medium", "light"}, []string{flow[0].Category, flow[1].Category, flow[2].Category})
	require.JSONEq(t, `{"HKMenstrualCycleStart": "1"}`, string(flow[0].Metadata))

	require.Equal(t, "not_applicable", e.samplesOf(t, "pregnancy")[0].Category)

	high := e.samplesOf(t, "high_heart_rate_event")
	require.Len(t, high, 1)
	require.Equal(t, 10*time.Minute, high[0].End.Sub(high[0].Start))
	require.JSONEq(t, `{"threshold": 120}`, string(high[0].Metadata))
	require.Len(t, e.samplesOf(t, "low_heart_rate_event"), 1)
	require.Len(t, e.samplesOf(t, "irregular_heart_rhythm_event"), 1)
	require.Empty(t, e.samplesOf(t, "heart_rate"), "the readings of a notification are not stored")
}

// Given the events fixture sent again, then every item that was stored counts as a duplicate.
func TestPipeline_EventsSentAgain_AreDuplicates(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)
	e.pushPayload(t, "Default", fixture(t, "events.json"))

	again := e.pushPayload(t, "Default", fixture(t, "events.json"))

	require.Equal(t, store.ImportCompleted, again.Status)
	require.Equal(t, store.ImportCounters{Received: 17, Duplicates: 10, Invalid: 4, Unsupported: 3}, again.Report.Total)
	require.Len(t, e.samplesOf(t, "menstrual_flow"), 3)
}
