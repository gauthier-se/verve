package healthautoexport_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/ingest/healthautoexport"
	"github.com/gauthier-se/verve/internal/store"
)

// update rewrites the golden files, whose diff then shows every change of the decoding.
var update = flag.Bool("update", false, "rewrite the golden files in testdata")

// The identifiers under which the sections that Verve never stores count (Storage and aggregates
// FR-1).
const (
	electrocardiogram = "HKDataTypeIdentifierElectrocardiogram"
	medicationDose    = "HKMedicationDoseEventTypeIdentifierMedicationDoseEvent"
	stateOfMind       = "HKDataTypeIdentifierStateOfMind"
)

// line is what a golden line holds of a record: the kinds it lacks are left out.
type line struct {
	Position    int64
	Quantity    *ingest.QuantitySample `json:",omitempty"`
	Category    *ingest.CategorySample `json:",omitempty"`
	Workout     *ingest.Workout        `json:",omitempty"`
	Invalid     *ingest.Invalid        `json:",omitempty"`
	Unsupported *ingest.Unsupported    `json:",omitempty"`
	Warning     string                 `json:",omitempty"`
}

// errorLine is the last golden line of a payload whose read ends with an error.
type errorLine struct {
	Error string
}

// paris is the time zone of the user of the tests.
var paris = func() *time.Location {
	loc, err := time.LoadLocation("Europe/Paris")
	if err != nil {
		panic(err)
	}

	return loc
}()

// options returns the options of the decoding of a request whose automation-aggregation header is
// aggregation, with the shipped catalogs, for a user in Paris.
func options(t *testing.T, aggregation string) healthautoexport.Options {
	t.Helper()

	cat, err := catalog.Shipped()
	require.NoError(t, err)

	activities, err := catalog.ShippedActivities()
	require.NoError(t, err)

	grouping, err := healthautoexport.ParseGrouping(aggregation)
	require.NoError(t, err)

	return healthautoexport.Options{Catalog: cat, Activities: activities, Grouping: grouping, Location: paris}
}

// read opens payload as the payload of an unsummarized request, and reads its records, until the end
// or the first error, which it returns.
func read(t *testing.T, payload []byte) ([]ingest.Record, error) {
	t.Helper()

	return readWith(t, payload, options(t, "Default"))
}

// readWith opens payload with opts, and reads its records, until the end or the first error, which it
// returns.
func readWith(t *testing.T, payload []byte, opts healthautoexport.Options) ([]ingest.Record, error) {
	t.Helper()

	p, err := healthautoexport.Open(t.Context(), bytes.NewReader(payload), opts)
	if err != nil {
		return nil, err
	}

	var records []ingest.Record

	for r, err := range p.Records(t.Context()) {
		if err != nil {
			return records, err
		}

		records = append(records, r)
	}

	return records, nil
}

// readFixture reads the records of the payload of testdata named name, and requires no error.
func readFixture(t *testing.T, name string) ([]byte, []ingest.Record) {
	t.Helper()

	payload, err := os.ReadFile(filepath.Join("testdata", name)) //nolint:gosec // G304: a payload of testdata
	require.NoError(t, err)

	records, err := read(t, payload)
	require.NoError(t, err)

	return payload, records
}

// fixtureAggregations are the automation-aggregation headers that the payloads of testdata are sent
// with: Default for the others.
var fixtureAggregations = map[string]string{
	"metrics-summarized.json": "Hours",
	"sleep-summarized.json":   "Days",
	"batch-1.json":            "Hours",
	"batch-2.json":            "Hours",
}

// fixtureOptions returns the options of the decoding of the payload of testdata named name.
func fixtureOptions(t *testing.T, name string) healthautoexport.Options {
	t.Helper()

	aggregation, ok := fixtureAggregations[name]
	if !ok {
		aggregation = "Default"
	}

	return options(t, aggregation)
}

// Given the payloads of Health Auto Export in testdata, each sent with its automation-aggregation
// header, when they are decoded, then they yield the records of their golden files, one per line, at
// the byte offset of their item, and a payload whose read fails ends with its error. -update rewrites
// them.
func TestRecords_PayloadsOfTestdata_MatchGoldenFiles(t *testing.T) {
	t.Parallel()

	payloads, err := filepath.Glob(filepath.Join("testdata", "*.json"))
	require.NoError(t, err)
	require.NotEmpty(t, payloads)

	for _, path := range payloads {
		t.Run(filepath.Base(path), func(t *testing.T) {
			t.Parallel()

			payload, err := os.ReadFile(path) //nolint:gosec // G304: a payload of testdata
			require.NoError(t, err)

			records, readErr := readWith(t, payload, fixtureOptions(t, filepath.Base(path)))

			var got bytes.Buffer

			enc := json.NewEncoder(&got)
			enc.SetEscapeHTML(false)

			for _, r := range records {
				require.NoError(t, enc.Encode(line{
					Position: r.Position, Quantity: r.Quantity, Category: r.Category, Workout: r.Workout,
					Invalid: r.Invalid, Unsupported: r.Unsupported, Warning: r.Warning,
				}))
			}

			if readErr != nil {
				require.NoError(t, enc.Encode(errorLine{Error: readErr.Error()}))
			}

			golden := strings.TrimSuffix(path, ".json") + ".golden"

			if *update {
				require.NoError(t, os.WriteFile(golden, got.Bytes(), 0o600)) //nolint:gosec // G703: a golden file of testdata
			}

			want, err := os.ReadFile(golden) //nolint:gosec // G304: a golden file of testdata
			require.NoError(t, err)
			require.Equal(t, string(want), got.String(), "%s differs, run the tests with -update to rewrite it", golden)
		})
	}
}

// Given a payload with items in ecg, medications and stateOfMind, when it is decoded, then each item
// is an unsupported record under the identifier of its section, in the order of the payload.
func TestRecords_EcgMedicationsAndStateOfMind_AreUnsupportedUnderTheirIdentifiers(t *testing.T) {
	t.Parallel()

	_, records := readFixture(t, "unsupported.json")

	identifiers := make([]string, 0, len(records))

	for _, r := range records {
		require.NotNil(t, r.Unsupported, "record at %d is not unsupported: %+v", r.Position, r)

		identifiers = append(identifiers, r.Unsupported.Identifier)
	}

	require.Equal(t, []string{electrocardiogram, medicationDose, medicationDose, stateOfMind, stateOfMind}, identifiers)
}

// eventsOf returns the records of the events fixture, in the order of its items: the symptoms, the
// cycle tracking items, then the heart rate notifications.
func eventsOf(t *testing.T) []ingest.Record {
	t.Helper()

	_, records := readFixture(t, "events.json")
	require.Len(t, records, 17, "an item of a section that the help center does not list yields none")

	return records
}

// Given symptoms, when they are decoded, then each is a category sample of the type of its name, of
// the value of its severity, from start to end, on the source of its source, with HKMenstrualCycleStart
// of value 1 when cycleStart is true, and on the unknown source when it has none.
func TestRecords_Symptoms_AreCategorySamplesOfTheirSeverity(t *testing.T) {
	t.Parallel()

	records := eventsOf(t)

	require.Equal(t, &ingest.CategorySample{
		Type: "HKCategoryTypeIdentifierHeadache", Value: "HKCategoryValueSeverityMild",
		Start: "2026-11-28T14:00:00+01:00", End: "2026-11-28T16:30:00+01:00",
		Source: store.SourceInfo{Name: "Health"},
	}, records[0].Category)

	require.Equal(t, &ingest.CategorySample{
		Type: "HKCategoryTypeIdentifierMenstrualFlow", Value: "HKCategoryValueVaginalBleedingHeavy",
		Start: "2026-11-27T00:00:00+01:00", End: "2026-11-27T00:00:00+01:00",
		Source: store.SourceInfo{Name: "Health"}, Metadata: json.RawMessage(`{"HKMenstrualCycleStart":"1"}`),
	}, records[1].Category)

	require.Equal(t, &ingest.CategorySample{
		Type: "HKCategoryTypeIdentifierMoodChanges", Value: "HKCategoryValuePresencePresent",
		Start: "2026-11-28T20:00:00+01:00", End: "2026-11-28T20:00:00+01:00",
		Source: store.SourceInfo{Name: "Unknown (Health Auto Export)"},
	}, records[2].Category)
}

// Given a cycle tracking item, when it is decoded, then it is a category sample of the type of its
// name, of the value of its value, an empty value standing for the only value of its type, on the
// source "Unknown (Health Auto Export)", with HKMenstrualCycleStart when isCycleStart is true.
func TestRecords_CycleTracking_AreCategorySamplesOnTheUnknownSource(t *testing.T) {
	t.Parallel()

	records := eventsOf(t)
	unknown := store.SourceInfo{Name: "Unknown (Health Auto Export)"}

	require.Equal(t, &ingest.CategorySample{
		Type: "HKCategoryTypeIdentifierMenstrualFlow", Value: "HKCategoryValueVaginalBleedingMedium",
		Start: "2026-11-27T00:00:00+01:00", End: "2026-11-27T00:00:00+01:00",
		Source: unknown, Metadata: json.RawMessage(`{"HKMenstrualCycleStart":"1"}`),
	}, records[7].Category)

	require.Equal(t, &ingest.CategorySample{
		Type: "HKCategoryTypeIdentifierMenstrualFlow", Value: "HKCategoryValueVaginalBleedingLight",
		Start: "2026-11-28T00:00:00+01:00", End: "2026-11-28T23:59:59+01:00", Source: unknown,
	}, records[8].Category)

	require.Equal(t, &ingest.CategorySample{
		Type: "HKCategoryTypeIdentifierPregnancy", Value: "HKCategoryValueNotApplicable",
		Start: "2026-11-20T00:00:00+01:00", End: "2026-11-29T00:00:00+01:00", Source: unknown,
	}, records[9].Category, "an empty value is the only value of its type")

	require.Equal(t, "HKCategoryValueOvulationTestResultLuteinizingHormoneSurge", records[10].Category.Value)
}

// Given a heart rate notification, when it is decoded, then it is a category sample of the event type
// of its identifier, from start to end, on the source of its source object, with threshold in its
// metadata when it has one, and its heartRateData is neither stored nor counted.
func TestRecords_HeartRateNotifications_AreEventsWithoutTheirReadings(t *testing.T) {
	t.Parallel()

	records := eventsOf(t)

	require.Equal(t, &ingest.CategorySample{
		Type: "HKCategoryTypeIdentifierHighHeartRateEvent", Value: "HKCategoryValueNotApplicable",
		Start: "2026-11-28T10:00:00+01:00", End: "2026-11-28T10:10:00+01:00",
		Source:   store.SourceInfo{Name: "Apple Watch", BundleID: "com.apple.health.4E2D9A10-5B3C-4F6E-8A7D-1C2B3A4F5E6D"},
		Metadata: json.RawMessage(`{"threshold":120}`),
	}, records[13].Category)

	require.Equal(t, &ingest.CategorySample{
		Type: "HKCategoryTypeIdentifierLowHeartRateEvent", Value: "HKCategoryValueNotApplicable",
		Start: "2026-11-28T03:00:00+01:00", End: "2026-11-28T03:05:00+01:00",
		Source: store.SourceInfo{Name: "Apple Watch"},
	}, records[14].Category)

	require.Equal(t, "HKCategoryTypeIdentifierIrregularHeartRhythmEvent", records[15].Category.Type)

	for _, r := range records {
		require.Nil(t, r.Quantity, "heartRateData is not stored")
	}
}

// Given a name or a notification identifier that the catalog does not list, then the item is
// unsupported under the name as received, with a reason that names it. Given a value that the catalog
// does not list for its type, such as an empty value of a type with several values, a date that is
// not one of the app, or an item that is not an object, then it is invalid.
func TestRecords_UnlistedNamesAndValues_AreUnsupportedOrInvalid(t *testing.T) {
	t.Parallel()

	records := eventsOf(t)

	for i, name := range map[int]string{3: "Teleportation Sickness", 12: "Basal Moon Phase", 16: "future_heart_notification"} {
		require.NotNil(t, records[i].Unsupported, name)
		require.Equal(t, name, records[i].Unsupported.Identifier)
		require.Contains(t, records[i].Unsupported.Reason, name)
	}

	for _, i := range []int{4, 5, 6, 11} {
		require.NotNil(t, records[i].Invalid, "record %d", i)
		require.Equal(t, ingest.SampleRecord, records[i].Invalid.Of)
		require.NotEmpty(t, records[i].Invalid.Reason)
	}

	require.Equal(t, "HKCategoryTypeIdentifierHeadache", records[4].Invalid.Type)
	require.Contains(t, records[4].Invalid.Reason, "Headache")
	require.NotContains(t, records[4].Invalid.Reason, "Gigantic", "a reason never quotes a value")
	require.Equal(t, "HKCategoryTypeIdentifierMenstrualFlow", records[11].Invalid.Type)
}

// Given a payload, when its records are read, then the position of each record is the byte offset
// of the opening brace of its item, the positions increase strictly, and a second read yields the
// same records, so that a resumed import finds each record at the same position.
func TestRecords_Positions_AreTheOffsetsOfTheItemsOnEveryRead(t *testing.T) {
	t.Parallel()

	payload, first := readFixture(t, "unsupported.json")
	require.NotEmpty(t, first)

	for i, r := range first {
		require.Equal(t, byte('{'), payload[r.Position], "record %d is not at the start of its item", i)

		if i > 0 {
			require.Less(t, first[i-1].Position, r.Position)
		}
	}

	_, second := readFixture(t, "unsupported.json")
	require.Equal(t, first, second)
}

// v2Workout is a workout of export version 2, with the time series of activeEnergy that version 2
// adds when workout metrics are exported.
const v2Workout = `{"id": "8C1F0E52-6B7A-4D3E-9F21-0A5B6C7D8E92", "name": "Outdoor Walk",
  "start": "2026-11-29 12:00:00 +0100", "end": "2026-11-29 12:41:00 +0100", "duration": 2460,
  "activeEnergyBurned": {"qty": 182, "units": "kcal"},
  "activeEnergy": [{"date": "2026-11-29 12:00:00 +0100", "qty": 4.2, "units": "kcal", "source": "Apple Watch"}],
  "route": [{"latitude": 45.0001, "longitude": 5.0001, "altitude": 170.2, "timestamp": "2026-11-29 12:00:00 +0100"}]}`

// moodItem is an item of stateOfMind.
const moodItem = `{"id": "6E1B8C32-0D4F-4A70-9C23-8B0D2E4F6A82", "start": "2026-11-29T18:00:00Z", "end": "2026-11-29T18:00:00Z",
  "kind": "daily_mood", "labels": ["Peaceful"], "associations": ["Weather"], "valence": 0.5}`

// Given a workout in version 1 shape, with activeEnergy as a quantity, a route point with lat, or no
// id, when the read reaches it, then it stops with ErrVersion1, whose message tells to set Export
// Version to 2 in the automation, after the records before it. A workout of version 2, whose
// activeEnergy is a time series, is read as a workout.
func TestRecords_WorkoutInVersion1Shape_StopsAtIt(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		workout string
	}{
		{
			name: "activeEnergy as a quantity",
			workout: `{"id": "8C1F0E52-6B7A-4D3E-9F21-0A5B6C7D8E93", "name": "Outdoor Walk",
			  "start": "2026-11-29 12:00:00 +0100", "end": "2026-11-29 12:41:00 +0100",
			  "activeEnergy": {"qty": 182, "units": "kcal"}}`,
		},
		{
			name: "route point with lat",
			workout: `{"id": "8C1F0E52-6B7A-4D3E-9F21-0A5B6C7D8E94", "name": "Outdoor Walk",
			  "start": "2026-11-29 12:00:00 +0100", "end": "2026-11-29 12:41:00 +0100",
			  "route": [{"latitude": 45.0001, "longitude": 5.0001}, {"lat": 45.0002, "lon": 5.0002}]}`,
		},
		{
			name: "no id",
			workout: `{"name": "Outdoor Walk", "start": "2026-11-29 12:00:00 +0100", "end": "2026-11-29 12:41:00 +0100",
			  "activeEnergyBurned": {"qty": 182, "units": "kcal"}}`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			payload := `{"data": {"stateOfMind": [` + moodItem + `], "workouts": [` + v2Workout + `, ` + tt.workout + `, ` +
				v2Workout + `], "ecg": [{"classification": "Sinus Rhythm"}]}}`

			records, err := read(t, []byte(payload))
			require.ErrorIs(t, err, healthautoexport.ErrVersion1)
			require.NotErrorIs(t, err, healthautoexport.ErrInvalidPayload)
			require.Contains(t, err.Error(), "set Export Version to 2 in the automation")
			require.Len(t, records, 2, "the records before the workout are read, and none after it")
			require.Equal(t, ingest.Record{
				Position: int64(strings.Index(payload, moodItem)), Unsupported: &ingest.Unsupported{Identifier: stateOfMind},
			}, records[0])
			require.Equal(t, int64(strings.Index(payload, v2Workout)), records[1].Position)
			require.NotNil(t, records[1].Workout, "the workout of version 2 before it")
		})
	}
}

// Given a body that is not JSON, or whose top level has no data object, or whose section is not an
// array, when it is opened and read, then the read fails with ErrInvalidPayload, whose message is a
// fixed reason that never quotes the body.
func TestOpenAndRecords_BodyThatIsNotAPayload_Fails(t *testing.T) {
	t.Parallel()

	// secret stands for a value of the body, which no reason quotes.
	const secret = "s3cr3t"

	tests := []struct {
		name string
		body string
	}{
		{name: "empty body", body: ``},
		{name: "not JSON", body: `date,` + secret},
		{name: "CSV", body: "Date/Time,Step Count (count)\n2026-11-30 08:00:00,1240\n"},
		{name: "not an object", body: `["` + secret + `"]`},
		{name: "no data", body: `{"metrics": [], "name": "` + secret + `"}`},
		{name: "data null", body: `{"data": null}`},
		{name: "data not an object", body: `{"data": ["` + secret + `"]}`},
		{name: "truncated in a section", body: `{"data": {"stateOfMind": [` + moodItem},
		{name: "truncated after data", body: `{"data": {}`},
		{name: "invalid JSON in an item", body: `{"data": {"ecg": [{"classification": ` + secret + `}]}}`},
		{name: "invalid JSON in a skipped section", body: `{"data": {"metrics": [{"name": ` + secret + `}]}}`},
		{name: "data after the payload", body: `{"data": {}} {"` + secret + `": 1}`},
		{name: "metrics not an array", body: `{"data": {"metrics": {"name": "` + secret + `"}}}`},
		{name: "workouts not an array", body: `{"data": {"workouts": "` + secret + `"}}`},
		{name: "symptoms not an array", body: `{"data": {"symptoms": 1}}`},
		{name: "cycleTracking not an array", body: `{"data": {"cycleTracking": true}}`},
		{name: "heartRateNotifications not an array", body: `{"data": {"heartRateNotifications": {}}}`},
		{name: "ecg not an array", body: `{"data": {"ecg": "` + secret + `"}}`},
		{name: "medications not an array", body: `{"data": {"medications": {}}}`},
		{name: "stateOfMind not an array", body: `{"data": {"stateOfMind": 3}}`},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			_, err := read(t, []byte(tt.body))
			require.ErrorIs(t, err, healthautoexport.ErrInvalidPayload)
			require.NotErrorIs(t, err, healthautoexport.ErrVersion1)
			require.NotContains(t, err.Error(), secret)
		})
	}
}

// Given a payload whose sections are left out, null or empty, or that has members other than data,
// when it is decoded, then it yields no records and no error, as an iPhone that was locked sends.
func TestRecords_PayloadWithoutItems_YieldsNone(t *testing.T) {
	t.Parallel()

	for _, body := range []string{
		`{"data": {}}`,
		`{"data": {"metrics": [], "workouts": [], "ecg": null}}`,
		`{"version": 2, "data": {"stateOfMind": []}, "after": {"nested": [1, {"a": null}]}}`,
	} {
		records, err := read(t, []byte(body))
		require.NoError(t, err, body)
		require.Empty(t, records, body)
	}
}

// readCounter is a payload that counts the bytes read from it.
type readCounter struct {
	payload []byte
	read    atomic.Int64
}

func (r *readCounter) ReadAt(p []byte, off int64) (int, error) {
	n, err := bytes.NewReader(r.payload).ReadAt(p, off)
	r.read.Add(int64(n))

	return n, err
}

// Given a large payload, with a large metric before its items, when its records are read, then the
// first point comes after reading a small part of the metric, and the first item after the metric
// after reading a small part of the payload past it, so that decoding never holds the whole payload,
// or a whole metric, in memory.
func TestRecords_LargePayload_StreamsItemByItem(t *testing.T) {
	t.Parallel()

	const count = 20_000

	var body strings.Builder

	body.WriteString(`{"data": {"metrics": [{"name": "step_count", "units": "count", "data": [`)

	for i := range count {
		if i > 0 {
			body.WriteString(",")
		}

		body.WriteString(`{"date": "2026-11-30 08:00:00 +0100", "qty": 12, "source": "Apple Watch"}`)
	}

	body.WriteString(`]}], "stateOfMind": [`)
	metricEnd := body.Len()

	for i := range count {
		if i > 0 {
			body.WriteString(",")
		}

		body.WriteString(moodItem)
	}

	body.WriteString(`]}}`)

	payload := &readCounter{payload: []byte(body.String())}

	p, err := healthautoexport.Open(t.Context(), payload, options(t, "Hours"))
	require.NoError(t, err)

	n := 0

	for r, err := range p.Records(t.Context()) {
		require.NoError(t, err)

		switch n {
		case 0:
			require.NotNil(t, r.Quantity)
			require.Less(t, payload.read.Load(), int64(metricEnd/100), "the first point needs most of its metric")
		case count:
			require.NotNil(t, r.Unsupported)
			require.Less(t, payload.read.Load(), int64(metricEnd+(len(payload.payload)-metricEnd)/100),
				"the first item after the metric needs most of the payload")
		}

		n++
	}

	require.Equal(t, 2*count, n)
}

// errRead is the error of a failingReader.
var errRead = errors.New("disk read failed")

// failingReader is a payload whose reads fail once fail is set.
type failingReader struct {
	payload []byte
	fail    atomic.Bool
}

func (r *failingReader) ReadAt(p []byte, off int64) (int, error) {
	if r.fail.Load() {
		return 0, errRead
	}

	return bytes.NewReader(r.payload).ReadAt(p, off)
}

// Given a payload whose reads fail, when it is opened or its records are read, then they stop with
// the error of the read, which is not an invalid payload, so that the job retries.
func TestOpenAndRecords_ReadFailure_YieldsTheError(t *testing.T) {
	t.Parallel()

	payload, err := os.ReadFile(filepath.Join("testdata", "unsupported.json"))
	require.NoError(t, err)

	r := &failingReader{payload: payload}
	r.fail.Store(true)

	_, err = healthautoexport.Open(t.Context(), r, options(t, "Default"))
	require.ErrorIs(t, err, errRead)
	require.NotErrorIs(t, err, healthautoexport.ErrInvalidPayload)

	r.fail.Store(false)

	p, err := healthautoexport.Open(t.Context(), r, options(t, "Default"))
	require.NoError(t, err)

	r.fail.Store(true)

	var got error

	for _, err := range p.Records(t.Context()) {
		if err != nil {
			got = err

			break
		}
	}

	require.ErrorIs(t, got, errRead)
	require.NotErrorIs(t, got, healthautoexport.ErrInvalidPayload)
}

// Given a cancelled context, when a payload is opened or its records are read, then they stop with
// the error of the context.
func TestOpenAndRecords_CancelledContext_Stop(t *testing.T) {
	t.Parallel()

	payload, err := os.ReadFile(filepath.Join("testdata", "unsupported.json"))
	require.NoError(t, err)

	cancelled, cancel := context.WithCancel(t.Context())
	cancel()

	_, err = healthautoexport.Open(cancelled, bytes.NewReader(payload), options(t, "Default"))
	require.ErrorIs(t, err, context.Canceled)
	require.NotErrorIs(t, err, healthautoexport.ErrInvalidPayload)

	p, err := healthautoexport.Open(t.Context(), bytes.NewReader(payload), options(t, "Default"))
	require.NoError(t, err)

	var got error

	for _, err := range p.Records(cancelled) {
		got = err

		break
	}

	require.ErrorIs(t, got, context.Canceled)
}

// The HealthKit identifiers of the types and values that the metrics of the tests map to.
const (
	stepCount         = "HKQuantityTypeIdentifierStepCount"
	heartRate         = "HKQuantityTypeIdentifierHeartRate"
	walkingSpeed      = "HKQuantityTypeIdentifierWalkingSpeed"
	oxygenSaturation  = "HKQuantityTypeIdentifierOxygenSaturation"
	systolic          = "HKQuantityTypeIdentifierBloodPressureSystolic"
	diastolic         = "HKQuantityTypeIdentifierBloodPressureDiastolic"
	bloodGlucose      = "HKQuantityTypeIdentifierBloodGlucose"
	insulinDelivery   = "HKQuantityTypeIdentifierInsulinDelivery"
	handwashingEvent  = "HKCategoryTypeIdentifierHandwashingEvent"
	toothbrushing     = "HKCategoryTypeIdentifierToothbrushingEvent"
	sexualActivity    = "HKCategoryTypeIdentifierSexualActivity"
	sleepAnalysis     = "HKCategoryTypeIdentifierSleepAnalysis"
	notApplicable     = "HKCategoryValueNotApplicable"
	summarizedSource  = "Health Auto Export (summarized)"
	unknownSourceName = "Unknown (Health Auto Export)"
)

// The sources of the records of the tests.
var (
	summarized    = store.SourceInfo{Name: summarizedSource, Kind: store.SourceAggregated}
	unknownSource = store.SourceInfo{Name: unknownSourceName}
	watch         = store.SourceInfo{Name: "Apple Watch"}
)

// ptr returns a pointer to v.
func ptr(v float64) *float64 {
	return &v
}

// metricsPayload returns a payload whose metrics are metrics, JSON objects joined by commas.
func metricsPayload(metrics string) []byte {
	return []byte(`{"data": {"metrics": [` + metrics + `]}}`)
}

// recordsOf reads the records of a payload of metrics, sent with the automation-aggregation header
// aggregation, and returns them without their positions.
func recordsOf(t *testing.T, aggregation, metrics string) []ingest.Record {
	t.Helper()

	records, err := readWith(t, metricsPayload(metrics), options(t, aggregation))
	require.NoError(t, err)

	for i := range records {
		records[i].Position = 0
	}

	return records
}

// Given an automation-aggregation header that names a grouping, whatever its case, when it is parsed,
// then the request is summarized, and Default or a missing header make it unsummarized.
func TestParseGrouping_KnownValue_TellsWhetherTheRequestIsSummarized(t *testing.T) {
	t.Parallel()

	for _, aggregation := range []string{"Seconds", "Minutes", "Hours", "hours", "HOURS", "Days", "Weeks", "Months", "Years", "years"} {
		grouping, err := healthautoexport.ParseGrouping(aggregation)
		require.NoError(t, err, aggregation)
		require.True(t, grouping.Summarized(), aggregation)
	}

	for _, aggregation := range []string{"Default", "default", ""} {
		grouping, err := healthautoexport.ParseGrouping(aggregation)
		require.NoError(t, err, aggregation)
		require.False(t, grouping.Summarized(), aggregation)
	}

	hours, err := healthautoexport.ParseGrouping("HOURS")
	require.NoError(t, err)
	require.Equal(t, healthautoexport.Grouping{}, mustGrouping(t, ""), "the zero grouping is unsummarized")
	require.Equal(t, mustGrouping(t, "Hours"), hours)
}

// mustGrouping parses aggregation, and requires no error.
func mustGrouping(t *testing.T, aggregation string) healthautoexport.Grouping {
	t.Helper()

	grouping, err := healthautoexport.ParseGrouping(aggregation)
	require.NoError(t, err)

	return grouping
}

// Given an automation-aggregation header that names no grouping, such as Fortnights, when it is
// parsed, then it fails with ErrUnknownGrouping, whose message names it and tells what to change in
// the automation.
func TestParseGrouping_OtherValue_FailsNamingIt(t *testing.T) {
	t.Parallel()

	for _, aggregation := range []string{"Fortnights", "Hour", "Quarters", " Hours"} {
		_, err := healthautoexport.ParseGrouping(aggregation)
		require.ErrorIs(t, err, healthautoexport.ErrUnknownGrouping, aggregation)
		require.Contains(t, err.Error(), `"`+aggregation+`"`)
		require.Contains(t, err.Error(), "Time Grouping")
	}
}

// Given a summarized request, when a point has a date only, then it lasts the length of the grouping:
// a fixed length for Seconds, Minutes and Hours, and a calendar length in the time zone of the user
// for Days, Weeks, Months and Years, so that a Days point on a day that changes to or from daylight
// saving time lasts 23 or 25 hours. A point with start and end takes them.
func TestRecords_SummarizedPoint_LastsItsGrouping(t *testing.T) {
	t.Parallel()

	tests := []struct {
		aggregation string
		point       string
		start, end  string
	}{
		{"Seconds", `"date": "2026-11-30 10:00:05 +0100"`, "2026-11-30T10:00:05+01:00", "2026-11-30T10:00:06+01:00"},
		{"Minutes", `"date": "2026-11-30 10:01:00 +0100"`, "2026-11-30T10:01:00+01:00", "2026-11-30T10:02:00+01:00"},
		{"Hours", `"date": "2026-11-30 10:00:00 +0100"`, "2026-11-30T10:00:00+01:00", "2026-11-30T11:00:00+01:00"},
		{"hours", `"date": "2026-11-30 23:00:00 +0100"`, "2026-11-30T23:00:00+01:00", "2026-12-01T00:00:00+01:00"},
		{"HOURS", `"date": "2026-03-29 01:00:00 +0100"`, "2026-03-29T01:00:00+01:00", "2026-03-29T02:00:00+01:00"},
		{"Days", `"date": "2026-11-30 00:00:00 +0100"`, "2026-11-30T00:00:00+01:00", "2026-12-01T00:00:00+01:00"},
		{"Days", `"date": "2026-03-29 00:00:00 +0100"`, "2026-03-29T00:00:00+01:00", "2026-03-30T00:00:00+02:00"},
		{"Days", `"date": "2026-10-25 00:00:00 +0200"`, "2026-10-25T00:00:00+02:00", "2026-10-26T00:00:00+01:00"},
		{"Weeks", `"date": "2026-03-23 00:00:00 +0100"`, "2026-03-23T00:00:00+01:00", "2026-03-30T00:00:00+02:00"},
		{"Months", `"date": "2026-03-01 00:00:00 +0100"`, "2026-03-01T00:00:00+01:00", "2026-04-01T00:00:00+02:00"},
		{"Years", `"date": "2026-01-01 00:00:00 +0100"`, "2026-01-01T00:00:00+01:00", "2027-01-01T00:00:00+01:00"},
		{
			"Days", `"date": "2026-11-30 00:00:00 +0100", "start": "2026-11-30 08:00:00 +0100", "end": "2026-11-30 09:30:00 +0100"`,
			"2026-11-30T08:00:00+01:00", "2026-11-30T09:30:00+01:00",
		},
	}

	for _, tt := range tests {
		t.Run(tt.aggregation+" "+tt.start, func(t *testing.T) {
			t.Parallel()

			records := recordsOf(t, tt.aggregation, `{"name": "step_count", "units": "count", "data": [{`+tt.point+`, "qty": 412}]}`)
			require.Len(t, records, 1)
			require.NotNil(t, records[0].Quantity)
			require.Equal(t, tt.start, records[0].Quantity.Start)
			require.Equal(t, tt.end, records[0].Quantity.End)
		})
	}
}

// Given a request with automation-aggregation Hours, when it brings a step_count point dated 10:00,
// then it is a pre-aggregated sample from 10:00 to 11:00 on the source "Health Auto Export
// (summarized)", of kind aggregated, with the source of the point in its metadata.
func TestRecords_SummarizedPoint_IsPreAggregatedOnTheSummarizedSource(t *testing.T) {
	t.Parallel()

	records := recordsOf(t, "Hours", `{"name": "step_count", "units": "count", "data": [
	  {"date": "2026-11-30 10:00:00 +0100", "qty": 412, "source": "Apple Watch"},
	  {"date": "2026-11-30 11:00:00 +0100", "qty": 1033}]}`)

	require.Equal(t, []ingest.Record{
		{Quantity: &ingest.QuantitySample{
			Type: stepCount, Start: "2026-11-30T10:00:00+01:00", End: "2026-11-30T11:00:00+01:00", Value: 412, Unit: "count",
			PreAggregated: true, Source: summarized, Metadata: json.RawMessage(`{"source":"Apple Watch"}`),
		}},
		{Quantity: &ingest.QuantitySample{
			Type: stepCount, Start: "2026-11-30T11:00:00+01:00", End: "2026-11-30T12:00:00+01:00", Value: 1033, Unit: "count",
			PreAggregated: true, Source: summarized,
		}},
	}, records)
}

// Given an unsummarized request, then a point with start and end is a raw sample over them, a point
// with date only an instant, its source the name of a source without device model, and a point
// without source lands in the source "Unknown (Health Auto Export)".
func TestRecords_UnsummarizedPoint_IsARawSampleOnItsSource(t *testing.T) {
	t.Parallel()

	for _, aggregation := range []string{"Default", ""} {
		records := recordsOf(t, aggregation, `{"name": "step_count", "units": "count", "data": [
		  {"date": "2026-11-30 10:02:11 +0100", "start": "2026-11-30 10:02:11 +0100", "end": "2026-11-30 10:09:43 +0100", "qty": 642, "source": "Apple Watch"},
		  {"date": "2026-11-30 10:15:00 +0100", "qty": 120},
		  {"date": "2026-11-30 10:16:00 +0100", "qty": 8, "source": ""}]}`)

		require.Equal(t, []ingest.Record{
			{Quantity: &ingest.QuantitySample{
				Type: stepCount, Start: "2026-11-30T10:02:11+01:00", End: "2026-11-30T10:09:43+01:00", Value: 642, Unit: "count", Source: watch,
			}},
			{Quantity: &ingest.QuantitySample{
				Type: stepCount, Start: "2026-11-30T10:15:00+01:00", End: "2026-11-30T10:15:00+01:00", Value: 120, Unit: "count", Source: unknownSource,
			}},
			{Quantity: &ingest.QuantitySample{
				Type: stepCount, Start: "2026-11-30T10:16:00+01:00", End: "2026-11-30T10:16:00+01:00", Value: 8, Unit: "count", Source: unknownSource,
			}},
		}, records, aggregation)
	}
}

// Given heart_rate points, then a summarized one is a pre-aggregated point of value Avg with its Min
// and Max, an unsummarized one a raw sample of value Avg when Min, Avg and Max are equal, and a
// pre-aggregated point on its source otherwise, a point without Min or Max included. A point without
// Avg is invalid.
func TestRecords_HeartRate_IsAPointOfItsAverage(t *testing.T) {
	t.Parallel()

	const metric = `{"name": "heart_rate", "units": "count/min", "data": [
	  {"date": "2026-11-30 10:00:00 +0100", "Min": 58, "Avg": 72.5, "Max": 121, "source": "Apple Watch"},
	  {"date": "2026-11-30 11:00:00 +0100", "Min": 74, "Avg": 74, "Max": 74, "source": "Apple Watch"},
	  {"date": "2026-11-30 12:00:00 +0100", "Min": 61, "Max": 94, "qty": 70, "source": "Apple Watch"},
	  {"date": "2026-11-30 13:00:00 +0100", "Avg": 80, "source": "Apple Watch"}]}`

	invalid := ingest.Record{Invalid: &ingest.Invalid{
		Of: ingest.SampleRecord, Type: heartRate, Reason: "point of metric heart_rate has no Avg",
	}}

	require.Equal(t, []ingest.Record{
		{Quantity: &ingest.QuantitySample{
			Type: heartRate, Start: "2026-11-30T10:00:00+01:00", End: "2026-11-30T11:00:00+01:00", Value: 72.5, Unit: "count/min",
			Min: ptr(58), Max: ptr(121), PreAggregated: true, Source: summarized, Metadata: json.RawMessage(`{"source":"Apple Watch"}`),
		}},
		{Quantity: &ingest.QuantitySample{
			Type: heartRate, Start: "2026-11-30T11:00:00+01:00", End: "2026-11-30T12:00:00+01:00", Value: 74, Unit: "count/min",
			Min: ptr(74), Max: ptr(74), PreAggregated: true, Source: summarized, Metadata: json.RawMessage(`{"source":"Apple Watch"}`),
		}},
		invalid,
		{Quantity: &ingest.QuantitySample{
			Type: heartRate, Start: "2026-11-30T13:00:00+01:00", End: "2026-11-30T14:00:00+01:00", Value: 80, Unit: "count/min",
			PreAggregated: true, Source: summarized, Metadata: json.RawMessage(`{"source":"Apple Watch"}`),
		}},
	}, recordsOf(t, "Hours", metric))

	require.Equal(t, []ingest.Record{
		{Quantity: &ingest.QuantitySample{
			Type: heartRate, Start: "2026-11-30T10:00:00+01:00", End: "2026-11-30T10:00:00+01:00", Value: 72.5, Unit: "count/min",
			Min: ptr(58), Max: ptr(121), PreAggregated: true, Source: watch,
		}},
		{Quantity: &ingest.QuantitySample{
			Type: heartRate, Start: "2026-11-30T11:00:00+01:00", End: "2026-11-30T11:00:00+01:00", Value: 74, Unit: "count/min", Source: watch,
		}},
		invalid,
		{Quantity: &ingest.QuantitySample{
			Type: heartRate, Start: "2026-11-30T13:00:00+01:00", End: "2026-11-30T13:00:00+01:00", Value: 80, Unit: "count/min",
			PreAggregated: true, Source: watch,
		}},
	}, recordsOf(t, "Default", metric))
}

// Given a blood_pressure point, then it is a blood_pressure_systolic and a blood_pressure_diastolic
// sample of the same interval, at two positions that follow each other.
func TestRecords_BloodPressure_IsTwoSamples(t *testing.T) {
	t.Parallel()

	const point = `{"date": "2026-11-30 07:30:00 +0100", "start": "2026-11-30 07:30:00 +0100", "end": "2026-11-30 07:31:00 +0100", "systolic": 121, "diastolic": 79, "source": "Health"}`

	payload := metricsPayload(`{"name": "blood_pressure", "units": "mmHg", "data": [` + point + `]}`)
	position := int64(bytes.Index(payload, []byte(point)))
	health := store.SourceInfo{Name: "Health"}

	records, err := read(t, payload)
	require.NoError(t, err)
	require.Equal(t, []ingest.Record{
		{Position: position, Quantity: &ingest.QuantitySample{
			Type: systolic, Start: "2026-11-30T07:30:00+01:00", End: "2026-11-30T07:31:00+01:00", Value: 121, Unit: "mmHg", Source: health,
		}},
		{Position: position + 1, Quantity: &ingest.QuantitySample{
			Type: diastolic, Start: "2026-11-30T07:30:00+01:00", End: "2026-11-30T07:31:00+01:00", Value: 79, Unit: "mmHg", Source: health,
		}},
	}, records)

	summarizedRecords := recordsOf(t, "Hours", `{"name": "blood_pressure", "units": "mmHg", "data": [
	  {"date": "2026-11-30 07:00:00 +0100", "systolic": 118, "diastolic": 76}]}`)
	require.Equal(t, []ingest.Record{
		{Quantity: &ingest.QuantitySample{
			Type: systolic, Start: "2026-11-30T07:00:00+01:00", End: "2026-11-30T08:00:00+01:00", Value: 118, Unit: "mmHg",
			PreAggregated: true, Source: summarized,
		}},
		{Quantity: &ingest.QuantitySample{
			Type: diastolic, Start: "2026-11-30T07:00:00+01:00", End: "2026-11-30T08:00:00+01:00", Value: 76, Unit: "mmHg",
			PreAggregated: true, Source: summarized,
		}},
	}, summarizedRecords)
}

// Given blood_glucose with mealTime and insulin_delivery with reason, then each is a quantity sample
// with that field in its metadata, under its name in the payload.
func TestRecords_BloodGlucoseAndInsulinDelivery_KeepTheirFieldInMetadata(t *testing.T) {
	t.Parallel()

	const metrics = `{"name": "blood_glucose", "units": "mg/dL", "data": [
	  {"date": "2026-11-30 13:30:00 +0100", "qty": 132, "mealTime": "After Meal", "source": "Health"}]},
	  {"name": "insulin_delivery", "units": "IU", "data": [
	  {"date": "2026-11-30 08:00:00 +0100", "qty": 5, "reason": "Bolus", "source": "Health"}]}`

	health := store.SourceInfo{Name: "Health"}

	require.Equal(t, []ingest.Record{
		{Quantity: &ingest.QuantitySample{
			Type: bloodGlucose, Start: "2026-11-30T13:30:00+01:00", End: "2026-11-30T13:30:00+01:00", Value: 132, Unit: "mg/dL",
			Source: health, Metadata: json.RawMessage(`{"mealTime":"After Meal"}`),
		}},
		{Quantity: &ingest.QuantitySample{
			Type: insulinDelivery, Start: "2026-11-30T08:00:00+01:00", End: "2026-11-30T08:00:00+01:00", Value: 5, Unit: "IU",
			Source: health, Metadata: json.RawMessage(`{"reason":"Bolus"}`),
		}},
	}, recordsOf(t, "Default", metrics))

	require.Equal(t, []ingest.Record{
		{Quantity: &ingest.QuantitySample{
			Type: bloodGlucose, Start: "2026-11-30T13:30:00+01:00", End: "2026-11-30T14:30:00+01:00", Value: 132, Unit: "mg/dL",
			PreAggregated: true, Source: summarized, Metadata: json.RawMessage(`{"mealTime":"After Meal","source":"Health"}`),
		}},
		{Quantity: &ingest.QuantitySample{
			Type: insulinDelivery, Start: "2026-11-30T08:00:00+01:00", End: "2026-11-30T09:00:00+01:00", Value: 5, Unit: "IU",
			PreAggregated: true, Source: summarized, Metadata: json.RawMessage(`{"reason":"Bolus","source":"Health"}`),
		}},
	}, recordsOf(t, "Hours", metrics))
}

// Given unsummarized handwashing and toothbrushing points, then each is a category sample of
// handwashing_event or toothbrushing_event over its start and end, with its value in metadata. A
// summarized one counts as unsupported under its name.
func TestRecords_HandwashingAndToothbrushing_AreEvents(t *testing.T) {
	t.Parallel()

	const metrics = `{"name": "handwashing", "units": "s", "data": [
	  {"date": "2026-11-30 12:00:00 +0100", "start": "2026-11-30 12:00:00 +0100", "end": "2026-11-30 12:00:25 +0100", "qty": 25, "value": "Completed", "source": "Apple Watch"}]},
	  {"name": "toothbrushing", "units": "s", "data": [
	  {"date": "2026-11-30 08:00:00 +0100", "start": "2026-11-30 08:00:00 +0100", "end": "2026-11-30 08:01:10 +0100", "qty": 70, "value": "Incomplete"}]}`

	require.Equal(t, []ingest.Record{
		{Category: &ingest.CategorySample{
			Type: handwashingEvent, Start: "2026-11-30T12:00:00+01:00", End: "2026-11-30T12:00:25+01:00", Value: notApplicable,
			Source: watch, Metadata: json.RawMessage(`{"value":"Completed"}`),
		}},
		{Category: &ingest.CategorySample{
			Type: toothbrushing, Start: "2026-11-30T08:00:00+01:00", End: "2026-11-30T08:01:10+01:00", Value: notApplicable,
			Source: unknownSource, Metadata: json.RawMessage(`{"value":"Incomplete"}`),
		}},
	}, recordsOf(t, "Default", metrics))

	records := recordsOf(t, "Hours", metrics)
	require.Len(t, records, 2)

	for i, name := range []string{"handwashing", "toothbrushing"} {
		require.NotNil(t, records[i].Unsupported, name)
		require.Equal(t, name, records[i].Unsupported.Identifier)
		require.NotEmpty(t, records[i].Unsupported.Reason)
	}
}

// Given sleep_analysis, whatever the header, then a point with a value and start and end, or
// startDate and endDate, is a sleep_analysis sample over that interval, of the value of FR-6, and a
// summarized entry counts as unsupported under sleep_analysis, with a reason that tells to turn
// Summarize Data off in the sleep automation.
func TestRecords_SleepAnalysis_IsReadByTheShapeOfItsPoints(t *testing.T) {
	t.Parallel()

	const metric = `{"name": "sleep_analysis", "units": "hr", "data": [
	  {"date": "2026-11-29 23:21:00 +0100", "start": "2026-11-29 23:21:00 +0100", "end": "2026-11-30 00:40:00 +0100", "startDate": "2026-11-29 23:21:00 +0100", "endDate": "2026-11-30 00:40:00 +0100", "qty": 1.3, "value": "Core", "source": "Apple Watch"},
	  {"date": "2026-11-30 00:40:00 +0100", "startDate": "2026-11-30 00:40:00 +0100", "endDate": "2026-11-30 01:45:00 +0100", "qty": 1.1, "value": "Asleep"},
	  {"date": "2026-11-30 00:00:00 +0100", "totalSleep": 7.42, "asleep": 0, "core": 4.1, "deep": 1.12, "rem": 2.2, "awake": 0.35, "inBed": 7.9,
	   "sleepStart": "2026-11-29 23:21:00 +0100", "sleepEnd": "2026-11-30 07:05:00 +0100", "source": "Apple Watch"}]}`

	for _, aggregation := range []string{"Default", "Hours", "Days"} {
		records := recordsOf(t, aggregation, metric)
		require.Len(t, records, 3, aggregation)

		require.Equal(t, []ingest.Record{
			{Category: &ingest.CategorySample{
				Type: sleepAnalysis, Start: "2026-11-29T23:21:00+01:00", End: "2026-11-30T00:40:00+01:00",
				Value: "HKCategoryValueSleepAnalysisAsleepCore", Source: watch,
			}},
			{Category: &ingest.CategorySample{
				Type: sleepAnalysis, Start: "2026-11-30T00:40:00+01:00", End: "2026-11-30T01:45:00+01:00",
				Value: "HKCategoryValueSleepAnalysisAsleepUnspecified", Source: unknownSource,
			}},
		}, records[:2], aggregation)

		require.NotNil(t, records[2].Unsupported, aggregation)
		require.Equal(t, "sleep_analysis", records[2].Unsupported.Identifier)
		require.Contains(t, records[2].Unsupported.Reason, "turn Summarize Data off in the sleep automation")
	}
}

// Given a sleep_analysis point whose value is not a sleep value of the app, or without its interval,
// then it is invalid, with a reason that names the metric and never quotes the value.
func TestRecords_SleepAnalysisOfAnotherValueOrWithoutInterval_IsInvalid(t *testing.T) {
	t.Parallel()

	records := recordsOf(t, "Default", `{"name": "sleep_analysis", "units": "hr", "data": [
	  {"start": "2026-11-30 06:50:00 +0100", "end": "2026-11-30 06:55:00 +0100", "value": "Napping"},
	  {"date": "2026-11-30 06:50:00 +0100", "end": "2026-11-30 06:55:00 +0100", "value": "Core"}]}`)

	require.Len(t, records, 2)

	for _, r := range records {
		require.NotNil(t, r.Invalid)
		require.Equal(t, ingest.SampleRecord, r.Invalid.Of)
		require.Equal(t, sleepAnalysis, r.Invalid.Type)
		require.Contains(t, r.Invalid.Reason, "sleep_analysis")
		require.NotContains(t, r.Invalid.Reason, "Napping")
	}
}

// Given a metric name that the catalog does not list, then each of its points counts as unsupported
// under the name as received, at the position of the point.
func TestRecords_UnlistedMetricName_IsUnsupportedUnderTheName(t *testing.T) {
	t.Parallel()

	const (
		first  = `{"date": "2026-11-30 10:00:00 +0100", "qty": 1, "source": "Apple Watch"}`
		second = `{"date": "2026-11-30 11:00:00 +0100", "qty": 1}`
	)

	for _, name := range []string{"new_metric", "Step_Count", "walking_running_distance_v2"} {
		payload := metricsPayload(`{"name": "` + name + `", "units": "count", "data": [` + first + `, ` + second + `]}`)

		records, err := readWith(t, payload, options(t, "Hours"))
		require.NoError(t, err)
		require.Len(t, records, 2, name)

		for i, point := range []string{first, second} {
			require.Equal(t, int64(bytes.Index(payload, []byte(point))), records[i].Position, name)
			require.NotNil(t, records[i].Unsupported, name)
			require.Equal(t, name, records[i].Unsupported.Identifier)
			require.NotEmpty(t, records[i].Unsupported.Reason)
		}
	}
}

// Given a point of another shape, such as sexual_activity with its counts, a qty for a category type
// such as apple_stand_hour, a quantity without qty or a point without date, then it is invalid, with
// a reason that names the metric.
func TestRecords_PointOfAnotherShape_IsInvalidNamingTheMetric(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name   string
		metric string
		typ    string
	}{
		{
			name: "sexual_activity",
			metric: `{"name": "sexual_activity", "units": "count", "data": [
			  {"date": "2026-11-30 00:00:00 +0100", "Unspecified": 0, "Protection Used": 1, "Protection Not Used": 0, "source": "Health"}]}`,
			typ: sexualActivity,
		},
		{
			name:   "step_count",
			metric: `{"name": "step_count", "units": "count", "data": [{"date": "2026-11-30 10:00:00 +0100", "value": "412"}]}`,
			typ:    stepCount,
		},
		{
			name:   "step_count",
			metric: `{"name": "step_count", "units": "count", "data": [{"qty": 412}]}`,
			typ:    stepCount,
		},
		{
			name:   "step_count",
			metric: `{"name": "step_count", "units": "count", "data": [{"date": "30/11/2026 10:00", "qty": 412}]}`,
			typ:    stepCount,
		},
		{
			name:   "apple_stand_hour",
			metric: `{"name": "apple_stand_hour", "units": "count", "data": [{"date": "2026-11-30 10:00:00 +0100", "qty": 1}]}`,
			typ:    "HKCategoryTypeIdentifierAppleStandHour",
		},
		{
			name:   "mindful_minutes",
			metric: `{"name": "mindful_minutes", "units": "min", "data": [{"date": "2026-11-30 10:00:00 +0100", "qty": 10}]}`,
			typ:    "HKCategoryTypeIdentifierMindfulSession",
		},
		{
			name:   "blood_pressure",
			metric: `{"name": "blood_pressure", "units": "mmHg", "data": [{"date": "2026-11-30 07:00:00 +0100", "systolic": 118}]}`,
		},
		{
			name:   "step_count",
			metric: `{"name": "step_count", "units": "count", "data": [412]}`,
			typ:    stepCount,
		},
	}

	for _, tt := range tests {
		for _, aggregation := range []string{"Default", "Hours"} {
			records := recordsOf(t, aggregation, tt.metric)
			require.Len(t, records, 1, tt.metric)
			require.NotNil(t, records[0].Invalid, tt.metric)
			require.Equal(t, ingest.SampleRecord, records[0].Invalid.Of)
			require.Equal(t, tt.typ, records[0].Invalid.Type, tt.metric)
			require.Contains(t, records[0].Invalid.Reason, tt.name, tt.metric)
			require.NotContains(t, records[0].Invalid.Reason, "412", "a reason never quotes a value")
		}
	}
}

// Given units, then bpm, mph and kmph are read as count/min, mi/hr and km/hr, a % value of 97 is read
// as 0.97, and another unit is kept as received, for the pipeline to find it invalid.
func TestRecords_Units_AreThoseOfHealthKit(t *testing.T) {
	t.Parallel()

	records := recordsOf(t, "Default", `
	  {"name": "heart_rate", "units": "bpm", "data": [{"date": "2026-11-30 10:00:00 +0100", "Min": 70, "Avg": 72, "Max": 81}]},
	  {"name": "walking_speed", "units": "mph", "data": [{"date": "2026-11-30 10:00:00 +0100", "qty": 3.1}]},
	  {"name": "walking_speed", "units": "kmph", "data": [{"date": "2026-11-30 10:00:00 +0100", "qty": 4.8}]},
	  {"name": "blood_oxygen_saturation", "units": "%", "data": [{"date": "2026-11-30 03:00:00 +0100", "qty": 97}]},
	  {"name": "step_count", "units": "furlong", "data": [{"date": "2026-11-30 10:00:00 +0100", "qty": 4}]}`)

	require.Len(t, records, 5)

	got := make([]ingest.Quantity, 0, len(records))
	for _, r := range records {
		require.NotNil(t, r.Quantity)

		got = append(got, ingest.Quantity{Value: r.Quantity.Value, Unit: r.Quantity.Unit})
	}

	require.Equal(t, []ingest.Quantity{
		{Value: 72, Unit: "count/min"},
		{Value: 3.1, Unit: "mi/hr"},
		{Value: 4.8, Unit: "km/hr"},
		{Value: 0.97, Unit: "%"},
		{Value: 4, Unit: "furlong"},
	}, got)
	require.Equal(t, ptr(70), records[0].Quantity.Min)
	require.Equal(t, walkingSpeed, records[1].Quantity.Type)
	require.Equal(t, oxygenSaturation, records[3].Quantity.Type)
}

// Given a metric whose data comes before its name and its units, when it is decoded, then it yields
// the records of the same metric in the usual order.
func TestRecords_DataBeforeNameAndUnits_YieldsTheSameRecords(t *testing.T) {
	t.Parallel()

	const points = `[{"date": "2026-11-30 10:00:00 +0100", "qty": 412, "source": "Apple Watch"},
	  {"date": "2026-11-30 11:00:00 +0100", "qty": 1033}]`

	usual := recordsOf(t, "Hours", `{"name": "step_count", "units": "count", "data": `+points+`}`)
	reversed := recordsOf(t, "Hours", `{"data": `+points+`, "units": "count", "name": "step_count"}`)
	require.Len(t, usual, 2)
	require.Equal(t, usual, reversed)
}

// Given a metric that is not an object, or without a name, or whose data is not an array, when it is
// decoded, then it is invalid at its position, and the read goes on with the next metric.
func TestRecords_MetricThatIsNotAMetric_IsInvalid(t *testing.T) {
	t.Parallel()

	for _, metric := range []string{
		`["step_count"]`,
		`"step_count"`,
		`{"units": "count", "data": [{"date": "2026-11-30 10:00:00 +0100", "qty": 412}]}`,
		`{"name": 12, "units": "count", "data": [{"date": "2026-11-30 10:00:00 +0100", "qty": 412}]}`,
		`{"name": null, "units": "count", "data": [{"date": "2026-11-30 10:00:00 +0100", "qty": 412}]}`,
		`{"name": "", "units": "count", "data": [{"date": "2026-11-30 10:00:00 +0100", "qty": 412}]}`,
		`{"name": "step_count", "units": "count", "data": {"qty": 412}}`,
	} {
		payload := metricsPayload(metric + `, {"name": "step_count", "units": "count", "data": [{"date": "2026-11-30 10:00:00 +0100", "qty": 412}]}`)

		records, err := read(t, payload)
		require.NoError(t, err, metric)
		require.Len(t, records, 2, metric)
		require.Equal(t, int64(bytes.Index(payload, []byte(metric))), records[0].Position, metric)
		require.NotNil(t, records[0].Invalid, metric)
		require.Equal(t, ingest.SampleRecord, records[0].Invalid.Of)
		require.NotEmpty(t, records[0].Invalid.Reason)
		require.NotNil(t, records[1].Quantity, metric)
	}
}

// The HealthKit identifiers of the types of the cycling series of a workout.
const (
	cyclingCadence = "HKQuantityTypeIdentifierCyclingCadence"
	cyclingPower   = "HKQuantityTypeIdentifierCyclingPower"
	cyclingSpeed   = "HKQuantityTypeIdentifierCyclingSpeed"
)

// runSource is the source of the run of the workout tests.
var runSource = store.SourceInfo{Name: "Apple Watch", BundleID: "com.apple.health.4E2D9A10-5B3C-4F6E-8A7D-1C2B3A4F5E6D"}

// runWorkout returns a run of export version 2 whose fields after its source are fields, JSON members
// joined by commas, or none when empty.
func runWorkout(fields string) string {
	w := `{"id": "8C1F0E52-6B7A-4D3E-9F21-0A5B6C7D8E95", "name": "Outdoor Run",
	  "start": "2026-11-29 07:30:00 +0100", "end": "2026-11-29 08:12:30 +0100", "duration": 2550,
	  "source": {"name": "Apple Watch", "identifier": "com.apple.health.4E2D9A10-5B3C-4F6E-8A7D-1C2B3A4F5E6D"}`
	if fields != "" {
		w += ", " + fields
	}

	return w + "}"
}

// workoutsPayload returns a payload whose workouts are workouts, JSON objects joined by commas.
func workoutsPayload(workouts string) []byte {
	return []byte(`{"data": {"workouts": [` + workouts + `]}}`)
}

// workoutRecords reads the records of a payload whose workouts are workouts, JSON objects joined by
// commas, and returns them without their positions.
func workoutRecords(t *testing.T, workouts string) []ingest.Record {
	t.Helper()

	records, err := read(t, workoutsPayload(workouts))
	require.NoError(t, err)

	for i := range records {
		records[i].Position = 0
	}

	return records
}

// onlyWorkout reads the records of a payload of the workout w, requires that it yields one workout
// record, and returns its workout.
func onlyWorkout(t *testing.T, w string) ingest.Workout {
	t.Helper()

	records := workoutRecords(t, w)
	require.Len(t, records, 1)
	require.NotNil(t, records[0].Workout, "%+v", records[0])

	return *records[0].Workout
}

// Given a version 2 workout with every field of FR-10, when it is decoded, then it is a workout record
// with id as external id, the activity type of its name, its start, end and duration in s, its
// location type and indoor flag, its totals as received, the average and max heart rate of
// heartRate, and the metadata entries of its temperature, humidity and intensity, each a string of
// its quantity and unit as the XML export writes them, humidity in hundredths of a percent, next to
// the entries of its metadata.
func TestRecords_Workout_HasTheFieldsOfFR10(t *testing.T) {
	t.Parallel()

	w := onlyWorkout(t, runWorkout(`"location": "Outdoor", "isIndoor": false,
	  "distance": {"qty": 7.42, "units": "km"}, "activeEnergyBurned": {"qty": 512.3, "units": "kcal"},
	  "totalEnergy": {"qty": 598.1, "units": "kcal"}, "elevationUp": {"qty": 160, "units": "ft"},
	  "elevationDown": {"qty": 47.9, "units": "m"},
	  "heartRate": {"min": {"qty": 96, "units": "bpm"}, "avg": {"qty": 148, "units": "bpm"}, "max": {"qty": 171, "units": "bpm"}},
	  "temperature": {"qty": 6.5, "units": "degC"}, "humidity": {"qty": 81, "units": "%"},
	  "intensity": {"qty": 10.2, "units": "kcal/hr·kg"},
	  "metadata": {"HKTimeZone": "Europe/Paris", "customField": {"label": "Shoes", "quantity": 2}}`))

	metadata := w.Metadata
	w.Metadata = nil

	require.Equal(t, ingest.Workout{
		UUID:         "8C1F0E52-6B7A-4D3E-9F21-0A5B6C7D8E95",
		ActivityType: "HKWorkoutActivityTypeRunning",
		Start:        "2026-11-29T07:30:00+01:00",
		End:          "2026-11-29T08:12:30+01:00",
		Duration:     &ingest.Quantity{Value: 2550, Unit: "s"},
		Totals: ingest.WorkoutTotals{
			Distance:           &ingest.Quantity{Value: 7.42, Unit: "km"},
			ActiveEnergy:       &ingest.Quantity{Value: 512.3, Unit: "kcal"},
			TotalEnergy:        &ingest.Quantity{Value: 598.1, Unit: "kcal"},
			ElevationAscended:  &ingest.Quantity{Value: 160, Unit: "ft"},
			ElevationDescended: &ingest.Quantity{Value: 47.9, Unit: "m"},
			AvgHeartRate:       &ingest.Quantity{Value: 148, Unit: "count/min"},
			MaxHeartRate:       &ingest.Quantity{Value: 171, Unit: "count/min"},
		},
		Indoor:       new(false),
		LocationType: store.LocationOutdoor,
		Source:       runSource,
	}, w)
	require.JSONEq(t, `{
	  "HKTimeZone": "Europe/Paris",
	  "customField": {"label": "Shoes", "quantity": 2},
	  "HKWeatherTemperature": "6.5 degC",
	  "HKWeatherHumidity": "8100 %",
	  "HKAverageMETs": "10.2 kcal/hr·kg"
	}`, string(metadata))
}

// Given the humidity of a workout, then HKWeatherHumidity is on the scale of the XML export, which
// writes 83.42 percent as 8342 %: a percent is multiplied by 100, and another unit is kept as
// received.
func TestRecords_WorkoutHumidity_IsOnTheScaleOfTheXMLExport(t *testing.T) {
	t.Parallel()

	for humidity, want := range map[string]string{
		`{"qty": 81, "units": "%"}`:    "8100 %",
		`{"qty": 83.42, "units": "%"}`: "8342 %",
		`{"qty": 0, "units": "%"}`:     "0 %",
		`{"qty": 0.81, "units": ""}`:   "0.81",
	} {
		t.Run(humidity, func(t *testing.T) {
			t.Parallel()

			w := onlyWorkout(t, runWorkout(`"humidity": `+humidity))

			var metadata map[string]string
			require.NoError(t, json.Unmarshal(w.Metadata, &metadata))
			require.Equal(t, map[string]string{"HKWeatherHumidity": want}, metadata)
		})
	}
}

// Given a workout with only its id, name, start and end, when it is decoded, then the fields it lacks
// are left out: no duration, totals, indoor flag or metadata, and an unknown location type.
func TestRecords_WorkoutWithoutOptionalFields_LeavesThemOut(t *testing.T) {
	t.Parallel()

	w := onlyWorkout(t, `{"id": "8C1F0E52-6B7A-4D3E-9F21-0A5B6C7D8E96", "name": "Running",
	  "start": "2026-11-29 07:30:00 +0100", "end": "2026-11-29 08:12:30 +0100"}`)

	require.Equal(t, ingest.Workout{
		UUID:         "8C1F0E52-6B7A-4D3E-9F21-0A5B6C7D8E96",
		ActivityType: "HKWorkoutActivityTypeRunning",
		Start:        "2026-11-29T07:30:00+01:00",
		End:          "2026-11-29T08:12:30+01:00",
		LocationType: store.LocationUnknown,
		Source:       unknownSource,
	}, w)
}

// Given heartRate, avgHeartRate and maxHeartRate, then the average and max heart rate are those of
// heartRate.avg and heartRate.max, or else those of avgHeartRate and maxHeartRate.
func TestRecords_WorkoutHeartRate_IsHeartRateOrElseAvgAndMaxHeartRate(t *testing.T) {
	t.Parallel()

	bpm := func(v float64) *ingest.Quantity { return &ingest.Quantity{Value: v, Unit: "count/min"} }

	tests := []struct {
		name     string
		fields   string
		avg, max *ingest.Quantity
	}{
		{
			name:   "heartRate only",
			fields: `"heartRate": {"min": {"qty": 96, "units": "bpm"}, "avg": {"qty": 148, "units": "bpm"}, "max": {"qty": 171, "units": "bpm"}}`,
			avg:    bpm(148), max: bpm(171),
		},
		{
			name:   "avgHeartRate and maxHeartRate only",
			fields: `"avgHeartRate": {"qty": 139, "units": "count/min"}, "maxHeartRate": {"qty": 166, "units": "count/min"}`,
			avg:    bpm(139), max: bpm(166),
		},
		{
			name: "both",
			fields: `"heartRate": {"avg": {"qty": 148, "units": "bpm"}, "max": {"qty": 171, "units": "bpm"}},
			  "avgHeartRate": {"qty": 147, "units": "bpm"}, "maxHeartRate": {"qty": 170, "units": "bpm"}`,
			avg: bpm(148), max: bpm(171),
		},
		{
			name: "heartRate without max",
			fields: `"heartRate": {"avg": {"qty": 148, "units": "bpm"}},
			  "avgHeartRate": {"qty": 147, "units": "bpm"}, "maxHeartRate": {"qty": 170, "units": "bpm"}`,
			avg: bpm(148), max: bpm(170),
		},
		{
			name: "none",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			w := onlyWorkout(t, runWorkout(tt.fields))

			require.Equal(t, tt.avg, w.Totals.AvgHeartRate)
			require.Equal(t, tt.max, w.Totals.MaxHeartRate)
		})
	}
}

// Given the location of a workout, then Indoor, Outdoor, Pool and Open Water are the location types
// indoor, outdoor, pool and open_water, and anything else, compared as received, is unknown.
func TestRecords_WorkoutLocation_IsItsLocationType(t *testing.T) {
	t.Parallel()

	tests := []struct {
		location string
		want     store.LocationType
	}{
		{location: `"Indoor"`, want: store.LocationIndoor},
		{location: `"Outdoor"`, want: store.LocationOutdoor},
		{location: `"Pool"`, want: store.LocationPool},
		{location: `"Open Water"`, want: store.LocationOpenWater},
		{location: `"outdoor"`, want: store.LocationUnknown},
		{location: `"Track"`, want: store.LocationUnknown},
		{location: `""`, want: store.LocationUnknown},
		{location: `null`, want: store.LocationUnknown},
	}

	for _, tt := range tests {
		t.Run(tt.location, func(t *testing.T) {
			t.Parallel()

			w := onlyWorkout(t, runWorkout(`"location": `+tt.location+`, "isIndoor": true`))

			require.Equal(t, tt.want, w.LocationType)
			require.Equal(t, new(true), w.Indoor, "the indoor flag is isIndoor, whatever the location")
		})
	}
}

// Given workout names, then a name that the activity catalog lists is the identifier of its activity
// type, and a name that it does not list is the name as received, which the pipeline stores as other
// with a warning.
func TestRecords_WorkoutName_IsTheIdentifierOfItsActivityType(t *testing.T) {
	t.Parallel()

	for name, want := range map[string]string{
		"Outdoor Run":                   "HKWorkoutActivityTypeRunning",
		"Indoor Run":                    "HKWorkoutActivityTypeRunning",
		"Cycling":                       "HKWorkoutActivityTypeCycling",
		"Swimming":                      "HKWorkoutActivityTypeSwimming",
		"Traditional Strength Training": "HKWorkoutActivityTypeTraditionalStrengthTraining",
		"Kite Flying":                   "Kite Flying",
		"running":                       "running",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			w := onlyWorkout(t, `{"id": "8C1F0E52-6B7A-4D3E-9F21-0A5B6C7D8E97", "name": "`+name+`",
			  "start": "2026-11-29 07:30:00 +0100", "end": "2026-11-29 08:12:30 +0100"}`)

			require.Equal(t, want, w.ActivityType)
		})
	}
}

// Given a source object, then its name is the name of the source and its identifier its bundle id.
// Given no source, or one without name, then the workout is on the source "Unknown (Health Auto
// Export)".
func TestRecords_WorkoutSource_IsItsSourceObject(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name   string
		source string
		want   store.SourceInfo
	}{
		{
			name:   "source object",
			source: `, "source": {"name": "Health Mate", "identifier": "com.withings.wiScaleNG"}`,
			want:   store.SourceInfo{Name: "Health Mate", BundleID: "com.withings.wiScaleNG"},
		},
		{
			name:   "source object without identifier",
			source: `, "source": {"name": "Health Mate"}`,
			want:   store.SourceInfo{Name: "Health Mate"},
		},
		{name: "no source", source: ``, want: unknownSource},
		{name: "null source", source: `, "source": null`, want: unknownSource},
		{name: "source without name", source: `, "source": {"identifier": "com.withings.wiScaleNG"}`, want: unknownSource},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			w := onlyWorkout(t, `{"id": "8C1F0E52-6B7A-4D3E-9F21-0A5B6C7D8E98", "name": "Running",
			  "start": "2026-11-29 07:30:00 +0100", "end": "2026-11-29 08:12:30 +0100"`+tt.source+`}`)

			require.Equal(t, tt.want, w.Source)
		})
	}
}

// Given heartRateData, heartRateRecovery, cyclingCadence, cyclingPower and cyclingSpeed, then each
// item is a pre-aggregated point of its type on the source of the workout, after the workout: an
// instant at its date, of Min, Avg and Max for heart rate, and of qty for the others, in the unit of
// HealthKit. Given stepCount, activeEnergy, basalEnergy, walkingAndRunningDistance, cyclingDistance,
// swimDistance and swimStroke, then none of their items is a record.
func TestRecords_WorkoutSeries_ArePointsOnTheSourceOfTheWorkout(t *testing.T) {
	t.Parallel()

	item := func(date, fields string) string {
		return `{"date": "2026-11-29 ` + date + ` +0100", ` + fields + `, "source": "Another Watch"}`
	}
	cumulative := `[` + item("07:30:00", `"qty": 12, "units": "count"`) + `]`

	records := workoutRecords(t, runWorkout(`
	  "stepCount": `+cumulative+`, "activeEnergy": `+cumulative+`, "basalEnergy": `+cumulative+`,
	  "heartRateData": [`+item("07:30:00", `"Min": 96, "Avg": 104, "Max": 112, "units": "bpm"`)+`,
	    `+item("07:31:00", `"Min": 110, "Avg": 121, "Max": 133, "units": "count/min"`)+`],
	  "walkingAndRunningDistance": `+cumulative+`, "cyclingDistance": `+cumulative+`,
	  "heartRateRecovery": [`+item("08:13:00", `"Min": 128, "Avg": 139, "Max": 150, "units": "bpm"`)+`],
	  "cyclingCadence": [`+item("07:30:00", `"qty": 82, "units": "count/min"`)+`],
	  "cyclingPower": [`+item("07:30:00", `"qty": 176, "units": "W"`)+`],
	  "swimDistance": `+cumulative+`, "swimStroke": `+cumulative+`,
	  "cyclingSpeed": [`+item("07:30:00", `"qty": 17.4, "units": "mph"`)+`]`))

	require.NotEmpty(t, records)
	require.NotNil(t, records[0].Workout, "the workout comes first")

	point := func(typ, at string, value float64, unit string, minimum, maximum *float64) ingest.Record {
		return ingest.Record{Quantity: &ingest.QuantitySample{
			Type: typ, Start: at, End: at, Value: value, Unit: unit, Min: minimum, Max: maximum,
			PreAggregated: true, Source: runSource,
		}}
	}

	require.Equal(t, []ingest.Record{
		point(heartRate, "2026-11-29T07:30:00+01:00", 104, "count/min", ptr(96), ptr(112)),
		point(heartRate, "2026-11-29T07:31:00+01:00", 121, "count/min", ptr(110), ptr(133)),
		point(heartRate, "2026-11-29T08:13:00+01:00", 139, "count/min", ptr(128), ptr(150)),
		point(cyclingCadence, "2026-11-29T07:30:00+01:00", 82, "count/min", nil, nil),
		point(cyclingPower, "2026-11-29T07:30:00+01:00", 176, "W", nil, nil),
		point(cyclingSpeed, "2026-11-29T07:30:00+01:00", 17.4, "mi/hr", nil, nil),
	}, records[1:])
}

// Given a workout without source, then its series are on the source "Unknown (Health Auto Export)",
// as the workout.
func TestRecords_WorkoutSeriesWithoutSource_AreOnTheUnknownSource(t *testing.T) {
	t.Parallel()

	records := workoutRecords(t, `{"id": "8C1F0E52-6B7A-4D3E-9F21-0A5B6C7D8E99", "name": "Cycling",
	  "start": "2026-11-29 14:00:00 +0100", "end": "2026-11-29 15:05:00 +0100",
	  "cyclingPower": [{"date": "2026-11-29 14:00:00 +0100", "qty": 176, "units": "W"}]}`)

	require.Len(t, records, 2)
	require.Equal(t, unknownSource, records[0].Workout.Source)
	require.Equal(t, unknownSource, records[1].Quantity.Source)
}

// Given a route, then its points are the route of the workout, each with its time, latitude,
// longitude, altitude, speed, course and accuracies, and without courseAccuracy and speedAccuracy.
func TestRecords_WorkoutRoute_IsTheRouteOfTheWorkout(t *testing.T) {
	t.Parallel()

	w := onlyWorkout(t, runWorkout(`"route": [
	  {"latitude": 45.0001, "longitude": 5.0001, "altitude": 172.4, "course": 92.1, "courseAccuracy": 5.2,
	   "horizontalAccuracy": 3.1, "verticalAccuracy": 2.4, "timestamp": "2026-11-29 07:30:00 +0100", "speed": 2.9, "speedAccuracy": 0.4},
	  {"latitude": -45.0002, "longitude": -5.0004, "timestamp": "2026-11-29 07:30:10 +0100"}]`))

	require.Equal(t, []ingest.RoutePoint{
		{
			Time: "2026-11-29T07:30:00+01:00", Latitude: 45.0001, Longitude: 5.0001, Altitude: ptr(172.4),
			Speed: ptr(2.9), Course: ptr(92.1), HorizontalAccuracy: ptr(3.1), VerticalAccuracy: ptr(2.4),
		},
		{Time: "2026-11-29T07:30:10+01:00", Latitude: -45.0002, Longitude: -5.0004},
	}, w.Route)
}

// Given events, segments, laps, splits, speeds, cadences, swimming fields and effort scores, then they
// are left out: the workout is the one without them, and has no events.
func TestRecords_WorkoutFieldsLeftOut_ChangeNothing(t *testing.T) {
	t.Parallel()

	without := onlyWorkout(t, runWorkout(`"distance": {"qty": 1500, "units": "m"}`))
	with := onlyWorkout(t, runWorkout(`"distance": {"qty": 1500, "units": "m"},
	  "events": [{"type": "pause", "date": "2026-11-29 07:50:00 +0100"}],
	  "segments": [{"start": "2026-11-29 07:30:00 +0100", "end": "2026-11-29 07:40:00 +0100"}],
	  "laps": [{"start": "2026-11-29 07:30:00 +0100", "end": "2026-11-29 07:36:00 +0100"}],
	  "splits": [{"distance": {"qty": 1, "units": "km"}, "duration": 344}],
	  "speed": {"qty": 10.47, "units": "km/hr"}, "avgSpeed": {"qty": 10.47, "units": "km/hr"},
	  "maxSpeed": {"qty": 13.1, "units": "km/hr"}, "stepCadence": {"qty": 172, "units": "count/min"},
	  "swimCadence": {"qty": 29, "units": "count/min"}, "flightsClimbed": {"qty": 3, "units": "count"},
	  "lapLength": {"qty": 25, "units": "m"}, "strokeStyle": "Freestyle", "swolfScore": 41,
	  "salinity": "Fresh Water", "totalSwimmingStrokeCount": {"qty": 1180, "units": "count"},
	  "effortScore": {"qty": 7, "units": "appleEffortScore"},
	  "estimatedEffortScore": {"qty": 6.8, "units": "appleEffortScore"}`))

	require.Equal(t, without, with)
	require.Nil(t, with.Events)
}

// Given the workouts fixture, when it is decoded, then the position of each record is the byte offset
// of the opening brace of its item: a workout at its workout, and a point of its series, which
// follows it, at its item, the positions increasing strictly, on every read.
func TestRecords_WorkoutPositions_AreTheOffsetsOfTheirItems(t *testing.T) {
	t.Parallel()

	payload, first := readFixture(t, "workouts.json")
	require.NotEmpty(t, first)

	workouts := 0

	for i, r := range first {
		require.Equal(t, byte('{'), payload[r.Position], "record %d is not at the start of its item", i)

		if r.Workout != nil {
			workouts++

			require.True(t, bytes.HasPrefix(payload[r.Position:], []byte(`{
        "id": "`+r.Workout.UUID)), "workout %s is not at its item", r.Workout.UUID)
		}

		if i > 0 {
			require.Less(t, first[i-1].Position, r.Position)
		}
	}

	require.Equal(t, 5, workouts)

	_, second := readFixture(t, "workouts.json")
	require.Equal(t, first, second)
}

// Given a workout that is not an object, whose start or end is not a date of the app, with a field of
// the wrong type, or a quantity without qty, then it is an invalid workout record with a reason that
// never quotes a value. The points of its series, which stand on their own, follow it.
func TestRecords_InvalidWorkout_IsAnInvalidRecord(t *testing.T) {
	t.Parallel()

	// secret stands for a value of the payload, which no reason quotes.
	const secret = "6E3C"

	series := `"heartRateData": [{"date": "2026-11-29 07:30:00 +0100", "Min": 96, "Avg": 104, "Max": 112, "units": "bpm"}]`
	watchSource := `"source": {"name": "Apple Watch", "identifier": "com.apple.health.4E2D9A10-5B3C-4F6E-8A7D-1C2B3A4F5E6D"}`

	tests := []struct {
		name     string
		workout  string
		reason   string
		noSeries bool
	}{
		{name: "not an object", workout: `"` + secret + `"`, reason: "workout is not an object", noSeries: true},
		{name: "array", workout: `[1, 2]`, reason: "workout is not an object", noSeries: true},
		{
			name: "start not a date",
			workout: `{"id": "8C1F0E52-6B7A-4D3E-9F21-0A5B6C7D8E9A", "name": "Running", "start": "` + secret + `",
			  "end": "2026-11-29 08:12:30 +0100", ` + watchSource + `, ` + series + `}`,
			reason: "workout has no start and end that are dates of the app",
		},
		{
			name: "no end",
			workout: `{"id": "8C1F0E52-6B7A-4D3E-9F21-0A5B6C7D8E9A", "name": "Running", "start": "2026-11-29 07:30:00 +0100", ` +
				watchSource + `, ` + series + `}`,
			reason: "workout has no start and end that are dates of the app",
		},
		{name: "id not a string", workout: runWorkout(`"id": 6, ` + series), reason: "workout has id of the wrong type"},
		{name: "distance not a quantity", workout: runWorkout(`"distance": "` + secret + `", ` + series), reason: "workout has distance of the wrong type"},
		{
			name:    "qty not a number",
			workout: runWorkout(`"totalEnergy": {"qty": "` + secret + `", "units": "kcal"}, ` + series),
			reason:  "workout has totalEnergy.qty of the wrong type",
		},
		{name: "duration not a number", workout: runWorkout(`"duration": "` + secret + `", ` + series), reason: "workout has duration of the wrong type"},
		{name: "isIndoor not a boolean", workout: runWorkout(`"isIndoor": "` + secret + `", ` + series), reason: "workout has isIndoor of the wrong type"},
		{name: "metadata not an object", workout: runWorkout(`"metadata": ["` + secret + `"], ` + series), reason: "workout has metadata of the wrong type"},
		{name: "quantity without qty", workout: runWorkout(`"distance": {"units": "km"}, ` + series), reason: "workout has distance without qty"},
		{name: "heart rate without qty", workout: runWorkout(`"heartRate": {"avg": {"units": "bpm"}}, ` + series), reason: "workout has heartRate.avg without qty"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			records := workoutRecords(t, tt.workout)

			want := []ingest.Record{{Invalid: &ingest.Invalid{Of: ingest.WorkoutRecord, Reason: tt.reason}}}
			if !tt.noSeries {
				want = append(want, ingest.Record{Quantity: &ingest.QuantitySample{
					Type: heartRate, Start: "2026-11-29T07:30:00+01:00", End: "2026-11-29T07:30:00+01:00",
					Value: 104, Unit: "count/min", Min: ptr(96), Max: ptr(112), PreAggregated: true, Source: runSource,
				}})
			}

			require.Equal(t, want, records)
			require.NotContains(t, tt.reason, secret)
		})
	}
}

// Given a route with a point without coordinates, or whose timestamp is not a date of the app, then
// the workout is stored without its route, with a warning that names the point and never a value,
// as the XML import leaves out a route file that it cannot read.
func TestRecords_UnreadableRoutePoint_LeavesTheRouteOutWithAWarning(t *testing.T) {
	t.Parallel()

	const secret = "6E3C"

	valid := `{"latitude": 45.0001, "longitude": 5.0001, "timestamp": "2026-11-29 07:30:00 +0100"}`

	for name, point := range map[string]string{
		"no latitude":           `{"longitude": 5.0001, "timestamp": "2026-11-29 07:30:10 +0100"}`,
		"no longitude":          `{"latitude": 45.0001, "timestamp": "2026-11-29 07:30:10 +0100"}`,
		"timestamp not a date":  `{"latitude": 45, "longitude": 5, "timestamp": "` + secret + `"}`,
		"no timestamp":          `{"latitude": 45, "longitude": 5}`,
		"latitude not a number": `{"latitude": "` + secret + `", "longitude": 5, "timestamp": "2026-11-29 07:30:10 +0100"}`,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			records := workoutRecords(t, runWorkout(`"distance": {"qty": 7.42, "units": "km"}, "route": [`+valid+`, `+point+`]`))

			require.Len(t, records, 1)
			require.NotNil(t, records[0].Workout, "%+v", records[0])
			require.Nil(t, records[0].Workout.Route)
			require.Equal(t, &ingest.Quantity{Value: 7.42, Unit: "km"}, records[0].Workout.Totals.Distance)
			require.Equal(t, "route point 1 has no latitude, longitude or timestamp that is a date of the app, so the route is left out",
				records[0].Warning)
		})
	}
}

// Given an item of a stored series that is not an object, without its value or its date, or a series
// that is not an array, then it is an invalid sample of the type of the series, which never quotes a
// value, and the workout and the other items are records.
func TestRecords_InvalidSeriesItem_IsAnInvalidSample(t *testing.T) {
	t.Parallel()

	const secret = "6E3C"

	valid := `{"date": "2026-11-29 07:31:00 +0100", "qty": 176, "units": "W"}`

	tests := []struct {
		name   string
		series string
		typ    string
		reason string
	}{
		{
			name:   "heart rate item without Avg",
			series: `"heartRateData": [{"date": "2026-11-29 07:30:00 +0100", "Min": 96, "Max": 112, "units": "bpm"}]`,
			typ:    heartRate,
			reason: "item of heartRateData of a workout has no Avg",
		},
		{
			name:   "item without qty",
			series: `"cyclingPower": [{"date": "2026-11-29 07:30:00 +0100", "units": "W"}, ` + valid + `]`,
			typ:    cyclingPower,
			reason: "item of cyclingPower of a workout has no qty",
		},
		{
			name:   "item whose date is not a date",
			series: `"cyclingPower": [{"date": "` + secret + `", "qty": 176, "units": "W"}, ` + valid + `]`,
			typ:    cyclingPower,
			reason: "item of cyclingPower of a workout has no date in the format yyyy-MM-dd HH:mm:ss Z",
		},
		{
			name:   "item not an object",
			series: `"heartRateRecovery": ["` + secret + `"]`,
			typ:    heartRate,
			reason: "item of heartRateRecovery of a workout is not an object",
		},
		{
			name:   "series not an array",
			series: `"cyclingCadence": {"qty": "` + secret + `"}`,
			typ:    cyclingCadence,
			reason: "cyclingCadence of a workout is not an array",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			records := workoutRecords(t, runWorkout(tt.series))

			require.GreaterOrEqual(t, len(records), 2)
			require.NotNil(t, records[0].Workout)
			require.Equal(t, ingest.Record{
				Invalid: &ingest.Invalid{Of: ingest.SampleRecord, Type: tt.typ, Reason: tt.reason},
			}, records[1])

			for _, r := range records[2:] {
				require.NotNil(t, r.Quantity, "the valid items are points")
			}
		})
	}
}

// Given a null series, then it yields nothing, as a series left out.
func TestRecords_NullSeries_YieldsNothing(t *testing.T) {
	t.Parallel()

	records := workoutRecords(t, runWorkout(`"heartRateData": null, "cyclingPower": []`))

	require.Len(t, records, 1)
	require.NotNil(t, records[0].Workout)
}

// Given route points outside the time range of the workout, then they are dropped with a warning
// that counts them, as the XML import drops them, so that the pipeline does not refuse the workout.
func TestRecords_RoutePointsOutsideTheWorkout_AreDroppedWithAWarning(t *testing.T) {
	t.Parallel()

	point := func(at string) string {
		return `{"latitude": 45.0001, "longitude": 5.0001, "timestamp": "2026-11-29 ` + at + ` +0100"}`
	}

	tests := []struct {
		name    string
		points  []string
		times   []string
		warning string
	}{
		{
			name:   "within, bounds included",
			points: []string{point("07:30:00"), point("07:50:00"), point("08:12:30")},
			times:  []string{"2026-11-29T07:30:00+01:00", "2026-11-29T07:50:00+01:00", "2026-11-29T08:12:30+01:00"},
		},
		{
			name:    "one before the start",
			points:  []string{point("07:29:59"), point("07:30:01")},
			times:   []string{"2026-11-29T07:30:01+01:00"},
			warning: "1 route point outside the workout is dropped",
		},
		{
			name:    "one before and one after",
			points:  []string{point("07:29:59"), point("07:50:00"), point("08:12:31")},
			times:   []string{"2026-11-29T07:50:00+01:00"},
			warning: "2 route points outside the workout are dropped",
		},
		{
			name:    "all outside",
			points:  []string{point("06:00:00"), point("09:00:00")},
			warning: "2 route points outside the workout are dropped",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			records := workoutRecords(t, runWorkout(`"route": [`+strings.Join(tt.points, ", ")+`]`))

			require.Len(t, records, 1)
			require.NotNil(t, records[0].Workout, "%+v", records[0])
			require.Equal(t, tt.warning, records[0].Warning)

			var times []string
			for _, p := range records[0].Workout.Route {
				times = append(times, p.Time)
			}

			require.Equal(t, tt.times, times)
		})
	}
}
