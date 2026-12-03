// Package healthautoexport decodes the JSON payloads that the Health Auto Export iOS app pushes, in
// its export version 2, into normalized records (Health Auto Export endpoint FR-4). It reads a
// payload as a stream, token by token, so that a payload of any size is never held in memory: Open
// checks its envelope, and Records reads its sections one item at a time.
package healthautoexport

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"iter"
	"math"
	"time"

	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/ingest"
)

// ErrInvalidPayload is the error of a body that is not a payload of the app: not valid JSON, not an
// object, without its data object, or with a section of data that is not an array. Such a body
// fails as a whole (FR-6 of Ingestion pipeline), and the message of the error is its reason, which
// never quotes the body.
var ErrInvalidPayload = errors.New("invalid payload")

// ErrVersion1 is the error of a payload of export version 1, met at its first workout in version 1
// shape (FR-2). Its message is the sample error message of the import, which tells how to fix the
// automation.
var ErrVersion1 = errors.New("the payload is in export version 1, which Verve does not read: " +
	"set Export Version to 2 in the automation")

// The identifiers under which the items of the sections that Verve never stores count, as Storage
// and aggregates FR-1 lists them (FR-12).
const (
	electrocardiogram = "HKDataTypeIdentifierElectrocardiogram"
	medicationDose    = "HKMedicationDoseEventTypeIdentifierMedicationDoseEvent"
	stateOfMind       = "HKDataTypeIdentifierStateOfMind"
)

// Options are what the decoding of a payload needs besides the payload.
type Options struct {
	// Catalog maps the names of the app to the types of the catalog (FR-5).
	Catalog *catalog.Catalog
	// Activities maps the workout names of the app to the activity types of the catalog (FR-10).
	Activities *catalog.Activities
	// Grouping is the grouping of the points of the request (FR-7).
	Grouping Grouping
	// Location is the time zone of the user, which the calendar groupings follow, UTC when nil.
	Location *time.Location
}

// Payload is a payload of the app whose envelope Open checked.
type Payload struct {
	r      io.ReaderAt
	points *pointDecoder
}

// Open reads the top level of the payload of r up to its data object, and checks that it is a JSON
// object with a data object. It returns an error wrapping ErrInvalidPayload when it is not, and
// another error when r fails or ctx is done. The rest of the payload is checked as Records reads it,
// with opts.
func Open(ctx context.Context, r io.ReaderAt, opts Options) (*Payload, error) {
	if _, err := openData(ctx, r); err != nil {
		return nil, err
	}

	loc := opts.Location
	if loc == nil {
		loc = time.UTC
	}

	return &Payload{r: r, points: &pointDecoder{
		catalog: opts.Catalog, activities: opts.Activities, grouping: opts.Grouping, loc: loc,
	}}, nil
}

// Records reads the records of the payload, as a stream, section by section in the order of the
// payload, with a reader per key of the data object. The position of a record is the byte offset of
// its item in the payload, the item of a metric being each of its points, and the second record of
// a point, the diastolic sample of a blood pressure reading, the next offset. The points of the
// series of a workout follow its workout, each at the offset of its item. Each call reads the
// payload again, and yields the same records.
//
// It yields an error, and stops, at the first workout in version 1 shape (ErrVersion1), at a part
// of the payload that is not valid (ErrInvalidPayload), or when the payload fails to read or ctx is
// done.
func (p *Payload) Records(ctx context.Context) iter.Seq2[ingest.Record, error] {
	return func(yield func(ingest.Record, error) bool) {
		dec, err := openData(ctx, p.r)
		if err == nil {
			err = (&reader{dec: dec, yield: yield, payload: p.r, points: p.points}).read(ctx)
		}

		if err != nil && !errors.Is(err, errStopped) {
			yield(ingest.Record{}, err)
		}
	}
}

// errStopped is the error that unwinds a read once its consumer stops it.
var errStopped = errors.New("stopped by the consumer")

// reader reads the data object of a payload, and yields its records.
type reader struct {
	dec   *json.Decoder
	yield func(ingest.Record, error) bool
	// payload is the payload that dec reads, which the points of a metric are read again from when
	// they come before its name.
	payload io.ReaderAt
	// points turns the points of the metrics and the workouts into records.
	points *pointDecoder
}

// read reads the members of the data object, whose opening brace dec read, then the rest of the
// payload, which must end with its top-level object.
func (r *reader) read(ctx context.Context) error {
	for r.dec.More() {
		if err := ctx.Err(); err != nil {
			return fmt.Errorf("read data: %w", err)
		}

		tok, err := r.dec.Token()
		if err != nil {
			return readError(err)
		}

		key := tok.(string)

		if err := r.section(ctx, key); err != nil {
			return err
		}
	}

	if _, err := r.dec.Token(); err != nil {
		return readError(err)
	}

	return finishPayload(ctx, r.dec)
}

// section reads the value of the member key of the data object. Each section of the app has its
// reader, and a key that the app may add in a later version is skipped.
func (r *reader) section(ctx context.Context, key string) error {
	switch key {
	case "ecg":
		return r.items(ctx, key, r.unsupported(electrocardiogram))
	case "medications":
		return r.items(ctx, key, r.unsupported(medicationDose))
	case "stateOfMind":
		return r.items(ctx, key, r.unsupported(stateOfMind))
	case "workouts":
		return r.items(ctx, key, r.workout)
	case "metrics":
		return r.items(ctx, key, r.metric)
	case "symptoms":
		return r.items(ctx, key, r.event(symptomSection))
	case "cycleTracking":
		return r.items(ctx, key, r.event(cycleTrackingSection))
	case "heartRateNotifications":
		return r.items(ctx, key, r.event(heartNotificationSection))
	default:
		return skip(ctx, r.dec)
	}
}

// items reads the array of the section name, calling item for each of its items, which reads it
// whole. A null section counts as left out.
func (r *reader) items(ctx context.Context, name string, item func(ctx context.Context) error) error {
	tok, err := r.dec.Token()

	switch {
	case err != nil:
		return readError(err)
	case tok == nil:
		return nil
	case tok != json.Delim('['):
		return invalid(name + " is not an array")
	}

	for r.dec.More() {
		if err := ctx.Err(); err != nil {
			return fmt.Errorf("read %s: %w", name, err)
		}

		if err := item(ctx); err != nil {
			return err
		}
	}

	if _, err := r.dec.Token(); err != nil {
		return readError(err)
	}

	return nil
}

// nextItem decodes the next item of an array, and returns it with its byte offset in the payload.
func (r *reader) nextItem() (json.RawMessage, int64, error) {
	var raw json.RawMessage
	if err := r.dec.Decode(&raw); err != nil {
		return nil, 0, readError(err)
	}

	return raw, r.dec.InputOffset() - int64(len(raw)), nil
}

// unsupported returns the reader of an item that counts as unsupported under identifier, whatever
// its content (FR-12).
func (r *reader) unsupported(identifier string) func(context.Context) error {
	return func(context.Context) error {
		_, position, err := r.nextItem()
		if err != nil {
			return err
		}

		return r.emit(ingest.Record{Position: position, Unsupported: &ingest.Unsupported{Identifier: identifier}})
	}
}

// event returns the reader of an item of the section s, which yields its record (FR-12).
func (r *reader) event(s eventSection) func(context.Context) error {
	return func(context.Context) error {
		raw, position, err := r.nextItem()
		if err != nil {
			return err
		}

		record := r.points.eventItem(s, raw)
		record.Position = position

		return r.emit(record)
	}
}

// workout reads a workout, and yields its records: the workout, then the points of its series. It
// returns an error wrapping ErrVersion1 for a workout in version 1 shape.
func (r *reader) workout(context.Context) error {
	raw, position, err := r.nextItem()
	if err != nil {
		return err
	}

	if isVersion1(raw) {
		return fmt.Errorf("workout at byte %d: %w", position, ErrVersion1)
	}

	for _, record := range r.points.workoutRecords(raw) {
		record.Position += position

		if err := r.emit(record); err != nil {
			return err
		}
	}

	return nil
}

// isVersion1 reports whether the workout raw is in the shape of export version 1 (FR-2): with
// activeEnergy as a quantity, where version 2 has activeEnergyBurned and the time series
// activeEnergy, with a route point that has lat, where version 2 has latitude, or without id. An
// item that is not an object is in neither shape.
func isVersion1(raw json.RawMessage) bool {
	var workout map[string]json.RawMessage
	if json.Unmarshal(raw, &workout) != nil {
		return false
	}

	if id, ok := workout["id"]; !ok || string(id) == "null" {
		return true
	}

	if energy, ok := workout["activeEnergy"]; ok && isObject(energy) {
		return true
	}

	var route []json.RawMessage
	if json.Unmarshal(workout["route"], &route) != nil {
		return false
	}

	for _, point := range route {
		var members map[string]json.RawMessage
		if json.Unmarshal(point, &members) != nil {
			continue
		}

		if _, ok := members["lat"]; ok {
			return true
		}
	}

	return false
}

// isObject reports whether raw is a JSON object.
func isObject(raw json.RawMessage) bool {
	return len(raw) > 0 && raw[0] == '{'
}

// openData reads the top level of the payload of r up to the opening brace of its data object, and
// returns the decoder, positioned inside it. The members before data are skipped.
func openData(ctx context.Context, r io.ReaderAt) (*json.Decoder, error) {
	dec := json.NewDecoder(io.NewSectionReader(r, 0, math.MaxInt64))

	tok, err := dec.Token()
	if err != nil {
		return nil, readError(err)
	}

	if tok != json.Delim('{') {
		return nil, invalid("payload is not a JSON object")
	}

	for dec.More() {
		if err := ctx.Err(); err != nil {
			return nil, fmt.Errorf("open payload: %w", err)
		}

		tok, err := dec.Token()
		if err != nil {
			return nil, readError(err)
		}

		if tok.(string) != "data" {
			if err := skip(ctx, dec); err != nil {
				return nil, err
			}

			continue
		}

		tok, err = dec.Token()
		if err != nil {
			return nil, readError(err)
		}

		if tok != json.Delim('{') {
			return nil, invalid("data is not an object")
		}

		return dec, nil
	}

	if _, err := dec.Token(); err != nil {
		return nil, readError(err)
	}

	return nil, invalid("payload has no data object")
}

// finishPayload reads the members of the top-level object after data, its closing brace, and
// checks that nothing follows it.
func finishPayload(ctx context.Context, dec *json.Decoder) error {
	for dec.More() {
		if _, err := dec.Token(); err != nil {
			return readError(err)
		}

		if err := skip(ctx, dec); err != nil {
			return err
		}
	}

	if _, err := dec.Token(); err != nil {
		return readError(err)
	}

	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		if err != nil {
			return readError(err)
		}

		return invalid("payload has data after its end")
	}

	return nil
}

// skip reads a value, token by token, so that even a large one is never held in memory. It stops
// once ctx is done, checked at each object or array that the value holds.
func skip(ctx context.Context, dec *json.Decoder) error {
	tok, err := dec.Token()
	if err != nil {
		return readError(err)
	}

	if tok != json.Delim('{') && tok != json.Delim('[') {
		return nil
	}

	if err := ctx.Err(); err != nil {
		return fmt.Errorf("skip value: %w", err)
	}

	return skipRest(ctx, dec)
}

// skipRest reads the rest of an object or an array whose opening token dec read, token by token.
func skipRest(ctx context.Context, dec *json.Decoder) error {
	for depth := 1; depth > 0; {
		tok, err := dec.Token()
		if err != nil {
			return readError(err)
		}

		switch tok {
		case json.Delim('{'), json.Delim('['):
			if err := ctx.Err(); err != nil {
				return fmt.Errorf("skip value: %w", err)
			}

			depth++
		case json.Delim('}'), json.Delim(']'):
			depth--
		}
	}

	return nil
}

// invalid returns an error wrapping ErrInvalidPayload with reason.
func invalid(reason string) error {
	return fmt.Errorf("%w: %s", ErrInvalidPayload, reason)
}

// readError returns the error of a read: one wrapping ErrInvalidPayload for a payload that is not
// valid JSON or ends early, and err for a failure of the reader.
func readError(err error) error {
	var syntax *json.SyntaxError

	switch {
	case errors.As(err, &syntax):
		return invalid(fmt.Sprintf("payload is not valid JSON at byte %d", syntax.Offset))
	case errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF):
		return invalid("payload ends early")
	default:
		return fmt.Errorf("read payload: %w", err)
	}
}
