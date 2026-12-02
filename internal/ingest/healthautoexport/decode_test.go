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

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/ingest/healthautoexport"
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

// read opens payload and reads its records, until the end or the first error, which it returns.
func read(t *testing.T, payload []byte) ([]ingest.Record, error) {
	t.Helper()

	p, err := healthautoexport.Open(t.Context(), bytes.NewReader(payload))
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

// Given the payloads of Health Auto Export in testdata, when they are decoded, then they yield the
// records of their golden files, one per line, at the byte offset of their item, and a payload
// whose read fails ends with its error. -update rewrites them.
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

			records, readErr := read(t, payload)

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

// Given payloads with items in metrics, workouts in version 2, symptoms, cycleTracking and
// heartRateNotifications, and a section that the help center does not list, when they are decoded,
// then they yield no records and no error: later stories store those sections.
func TestRecords_SectionsStoredLaterAndUnknownSections_YieldNoRecords(t *testing.T) {
	t.Parallel()

	for _, name := range []string{"metrics.json", "workouts.json", "events.json", "batch-1.json"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			_, records := readFixture(t, name)
			require.Empty(t, records)
		})
	}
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
// activeEnergy is a time series, is read past.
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
			require.Equal(t, []ingest.Record{
				{Position: int64(strings.Index(payload, moodItem)), Unsupported: &ingest.Unsupported{Identifier: stateOfMind}},
			}, records, "the records before the workout are read, and none after it")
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
// first record comes after reading a small part of the payload past the metric, so that decoding
// never holds the whole payload in memory.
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

	p, err := healthautoexport.Open(t.Context(), payload)
	require.NoError(t, err)

	n := 0

	for r, err := range p.Records(t.Context()) {
		require.NoError(t, err)
		require.NotNil(t, r.Unsupported)

		if n == 0 {
			require.Less(t, payload.read.Load(), int64(metricEnd+(len(payload.payload)-metricEnd)/100),
				"the first record needs most of the payload")
		}

		n++
	}

	require.Equal(t, count, n)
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

	_, err = healthautoexport.Open(t.Context(), r)
	require.ErrorIs(t, err, errRead)
	require.NotErrorIs(t, err, healthautoexport.ErrInvalidPayload)

	r.fail.Store(false)

	p, err := healthautoexport.Open(t.Context(), r)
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

	_, err = healthautoexport.Open(cancelled, bytes.NewReader(payload))
	require.ErrorIs(t, err, context.Canceled)
	require.NotErrorIs(t, err, healthautoexport.ErrInvalidPayload)

	p, err := healthautoexport.Open(t.Context(), bytes.NewReader(payload))
	require.NoError(t, err)

	var got error

	for _, err := range p.Records(cancelled) {
		got = err

		break
	}

	require.ErrorIs(t, got, context.Canceled)
}
