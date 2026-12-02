package healthautoexport

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"time"

	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/store"
)

// The per-user sources that the adapter attaches points to: the synthetic source of the summarized
// points, of kind aggregated (FR-7), and the source of the points without source, whose kind is
// detected as for any source (FR-9).
const (
	summarizedSourceName = "Health Auto Export (summarized)"
	unknownSourceName    = "Unknown (Health Auto Export)"
)

// dateLayout is the layout of the dates of the app (FR-4).
const dateLayout = "2006-01-02 15:04:05 -0700"

// bloodPressure is the name of the metric whose points each hold the two types of a blood pressure
// reading (FR-6), which the catalog therefore maps to no type.
const bloodPressure = "blood_pressure"

// The HealthKit identifiers of the types whose points have a shape of their own (FR-6).
const (
	heartRateType     = "HKQuantityTypeIdentifierHeartRate"
	systolicType      = "HKQuantityTypeIdentifierBloodPressureSystolic"
	diastolicType     = "HKQuantityTypeIdentifierBloodPressureDiastolic"
	sleepType         = "HKCategoryTypeIdentifierSleepAnalysis"
	handwashingType   = "HKCategoryTypeIdentifierHandwashingEvent"
	toothbrushingType = "HKCategoryTypeIdentifierToothbrushingEvent"
)

// extraFields are the fields of a quantity point that its metadata keeps, under their name in the
// payload, by the identifier of its type (FR-6).
var extraFields = map[string]string{
	"HKQuantityTypeIdentifierBloodGlucose":    "mealTime",
	"HKQuantityTypeIdentifierInsulinDelivery": "reason",
}

// unitAliases are the unit strings of the app that HealthKit writes otherwise, translated before the
// pipeline (Data and API notes).
var unitAliases = map[string]string{
	"bpm":  "count/min",
	"mph":  "mi/hr",
	"kmph": "km/hr",
}

// percent is the unit of a percentage, which the app writes from 0 to 100, and HealthKit and the
// pipeline as a fraction.
const percent = "%"

// The reasons of the sample error messages of the points that are not stored.
const (
	unlistedReason = "the catalog lists no type for this metric name, so Verve does not store it"
	eventReason    = "a summarized point of this event is an average duration, which Verve does not store: " +
		"export it from an automation with Summarize Data off"
	sleepReason = "summarized sleep is not stored, since it gives no time to the stages of a night: " +
		"turn Summarize Data off in the sleep automation"
)

// shape is how the points of a metric are read.
type shape int

const (
	// shapeUnlisted is the shape of a name that the catalog does not list: unsupported (FR-5).
	shapeUnlisted shape = iota
	shapeQuantity
	shapeHeartRate
	shapeBloodPressure
	shapeSleep
	// shapeEvent is the shape of handwashing and toothbrushing, events of HealthKit.
	shapeEvent
	// shapeOther is the shape of the other category types, such as sexual_activity: invalid.
	shapeOther
)

// metric is a metric of a payload, which tells how its points are read.
type metric struct {
	// name is the name of the metric, as received.
	name string
	// unit is the unit of its values as HealthKit writes it, and percent is true for a percentage
	// from 0 to 100.
	unit    string
	percent bool
	// typ is the type that the catalog maps name to, zero for blood pressure and for a name that the
	// catalog does not list.
	typ   catalog.Type
	shape shape
}

// decoder reads the points of the metrics of a payload with its options.
type decoder struct {
	catalog  *catalog.Catalog
	grouping Grouping
	loc      *time.Location
}

// metricOf returns the metric of name, whose values are in units.
func (d *decoder) metricOf(name, units string) metric {
	m := metric{name: name, unit: units, percent: units == percent}
	if alias, ok := unitAliases[units]; ok {
		m.unit = alias
	}

	if name == bloodPressure {
		m.shape = shapeBloodPressure

		return m
	}

	typ, ok := d.catalog.ByHAEName(name)
	if !ok {
		return m
	}

	m.typ = typ

	switch {
	case typ.Identifier == heartRateType:
		m.shape = shapeHeartRate
	case typ.Identifier == sleepType:
		m.shape = shapeSleep
	case typ.Identifier == handwashingType, typ.Identifier == toothbrushingType:
		m.shape = shapeEvent
	case typ.Kind == catalog.KindQuantity:
		m.shape = shapeQuantity
	default:
		m.shape = shapeOther
	}

	return m
}

// records returns the records of the point raw of m, without their positions: two for a blood
// pressure reading, and one otherwise.
func (d *decoder) records(m metric, raw json.RawMessage) []ingest.Record {
	if m.shape == shapeUnlisted {
		return []ingest.Record{{Unsupported: &ingest.Unsupported{Identifier: m.name, Reason: unlistedReason}}}
	}

	var p point
	if json.Unmarshal(raw, &p) != nil || p == nil {
		return m.invalid("is not an object")
	}

	switch m.shape {
	case shapeQuantity:
		return d.quantity(m, p)
	case shapeHeartRate:
		return d.heartRate(m, p)
	case shapeBloodPressure:
		return d.bloodPressure(m, p)
	case shapeSleep:
		return d.sleep(m, p)
	case shapeEvent:
		return d.event(m, p)
	default:
		return m.invalid("has a shape that Verve does not read")
	}
}

// quantity returns the quantity sample of p, a point of qty, with the extra field of its type in its
// metadata.
func (d *decoder) quantity(m metric, p point) []ingest.Record {
	qty, ok := p.number("qty")
	if !ok {
		return m.invalid("has no qty")
	}

	start, end, reason := d.interval(p, d.grouping)
	if reason != "" {
		return m.invalid(reason)
	}

	source, metadata := d.source(p, d.grouping.Summarized())

	if field, ok := extraFields[m.typ.Identifier]; ok && p.has(field) {
		metadata[field] = p[field]
	}

	return []ingest.Record{{Quantity: &ingest.QuantitySample{
		Type: m.typ.Identifier, Start: start, End: end, Value: m.value(qty), Unit: m.unit,
		PreAggregated: d.grouping.Summarized(), Source: source, Metadata: encode(metadata),
	}}}
}

// heartRate returns the sample of value Avg of p, a point of Min, Avg and Max: a pre-aggregated
// point with its Min and Max, those it has, unless the request is unsummarized and both equal Avg,
// for a raw sample on its source (FR-6).
func (d *decoder) heartRate(m metric, p point) []ingest.Record {
	avg, ok := p.number("Avg")
	if !ok {
		return m.invalid("has no Avg")
	}

	start, end, reason := d.interval(p, d.grouping)
	if reason != "" {
		return m.invalid(reason)
	}

	minimum, hasMin := p.number("Min")
	maximum, hasMax := p.number("Max")
	summarized := d.grouping.Summarized()
	source, metadata := d.source(p, summarized)

	s := &ingest.QuantitySample{
		Type: m.typ.Identifier, Start: start, End: end, Value: m.value(avg), Unit: m.unit,
		Source: source, Metadata: encode(metadata),
	}

	if !summarized && hasMin && hasMax && minimum == avg && maximum == avg {
		return []ingest.Record{{Quantity: s}}
	}

	s.PreAggregated = true

	if hasMin {
		s.Min = new(m.value(minimum))
	}

	if hasMax {
		s.Max = new(m.value(maximum))
	}

	return []ingest.Record{{Quantity: s}}
}

// bloodPressure returns the blood_pressure_systolic and blood_pressure_diastolic samples of p, a
// point of systolic and diastolic, over the same interval.
func (d *decoder) bloodPressure(m metric, p point) []ingest.Record {
	systolic, hasSystolic := p.number("systolic")
	diastolic, hasDiastolic := p.number("diastolic")

	if !hasSystolic || !hasDiastolic {
		return m.invalid("has no systolic or no diastolic")
	}

	start, end, reason := d.interval(p, d.grouping)
	if reason != "" {
		return m.invalid(reason)
	}

	source, metadata := d.source(p, d.grouping.Summarized())
	encoded := encode(metadata)

	records := make([]ingest.Record, 0, 2)
	for _, reading := range []struct {
		typ   string
		value float64
	}{{systolicType, systolic}, {diastolicType, diastolic}} {
		records = append(records, ingest.Record{Quantity: &ingest.QuantitySample{
			Type: reading.typ, Start: start, End: end, Value: m.value(reading.value), Unit: m.unit,
			PreAggregated: d.grouping.Summarized(), Source: source, Metadata: encoded,
		}})
	}

	return records
}

// sleep returns the sleep_analysis sample of p, a point of value over start and end, or startDate
// and endDate, whatever the grouping of the request (FR-6). A summarized point, of totalSleep and
// asleep, is unsupported.
func (d *decoder) sleep(m metric, p point) []ingest.Record {
	name, ok := p.text("value")
	if !ok {
		if p.has("totalSleep") || p.has("asleep") {
			return []ingest.Record{{Unsupported: &ingest.Unsupported{Identifier: m.name, Reason: sleepReason}}}
		}

		return m.invalid("has no value")
	}

	start, end, ok := d.span(p, "start", "end")
	if !ok {
		start, end, ok = d.span(p, "startDate", "endDate")
	}

	if !ok {
		return m.invalid("has no start and end that are dates of the app")
	}

	value, ok := m.typ.ValueByHAEName(name)
	if !ok {
		return m.invalid("has a value that the catalog does not list for it")
	}

	source, _ := d.source(p, false)

	return []ingest.Record{{Category: &ingest.CategorySample{
		Type: m.typ.Identifier, Start: start, End: end, Value: value.Identifier, Source: source,
	}}}
}

// event returns the category sample of p, a handwashing or toothbrushing point of an unsummarized
// request, of the only value of its type, with the value of the point in its metadata. A point of a
// summarized request, whose qty is an average, is unsupported (FR-6).
func (d *decoder) event(m metric, p point) []ingest.Record {
	if d.grouping.Summarized() {
		return []ingest.Record{{Unsupported: &ingest.Unsupported{Identifier: m.name, Reason: eventReason}}}
	}

	start, end, reason := d.interval(p, Grouping{})
	if reason != "" {
		return m.invalid(reason)
	}

	source, metadata := d.source(p, false)
	if p.has("value") {
		metadata["value"] = p["value"]
	}

	return []ingest.Record{{Category: &ingest.CategorySample{
		Type: m.typ.Identifier, Start: start, End: end, Value: m.typ.Values[0].Identifier,
		Source: source, Metadata: encode(metadata),
	}}}
}

// invalid returns the invalid record of a point of m, for the reason that the point what.
func (m metric) invalid(what string) []ingest.Record {
	return []ingest.Record{{Invalid: &ingest.Invalid{
		Of: ingest.SampleRecord, Type: m.typ.Identifier, Reason: "point of metric " + m.name + " " + what,
	}}}
}

// value returns v, a value of m, in its HealthKit unit: a fraction for a percentage.
func (m metric) value(v float64) float64 {
	if m.percent {
		return v / 100
	}

	return v
}

// interval returns the start and the end of p as RFC 3339 strings: its start and end when it has
// both, and otherwise its date, as an instant for an unsummarized request and as the start of a
// point of g otherwise (FR-7 and FR-9). It returns instead the reason of an invalid point, for a
// point without date or whose dates are not dates of the app.
func (d *decoder) interval(p point, g Grouping) (start, end, reason string) {
	if p.has("start") && p.has("end") {
		start, end, ok := d.span(p, "start", "end")
		if !ok {
			return "", "", "has a start or an end that is not a date of the app"
		}

		return start, end, ""
	}

	date, ok := p.text("date")
	if !ok {
		return "", "", "has no date"
	}

	t, err := parseDate(date)
	if err != nil {
		return "", "", "has a date that is not in the format yyyy-MM-dd HH:mm:ss Z"
	}

	if !g.Summarized() {
		return formatTime(t), formatTime(t), ""
	}

	return formatTime(t), formatTime(g.end(t, d.loc)), ""
}

// span returns the dates of the fields from and to of p as RFC 3339 strings, and false unless both
// are dates of the app.
func (d *decoder) span(p point, from, to string) (start, end string, ok bool) {
	first, ok := p.text(from)
	if !ok {
		return "", "", false
	}

	last, ok := p.text(to)
	if !ok {
		return "", "", false
	}

	s, err := parseDate(first)
	if err != nil {
		return "", "", false
	}

	e, err := parseDate(last)
	if err != nil {
		return "", "", false
	}

	return formatTime(s), formatTime(e), true
}

// source returns the source of p and the metadata that its sample starts with: for a pre-aggregated
// point of a summarized request, the summarized source, with the source of the point in its
// metadata, and otherwise the source of the point, or the unknown source for a point without one.
func (d *decoder) source(p point, summarized bool) (store.SourceInfo, map[string]json.RawMessage) {
	metadata := make(map[string]json.RawMessage)
	info, ok := sourceOf(p["source"])

	if summarized {
		if ok {
			metadata["source"] = mustMarshal(info.Name)
		}

		return store.SourceInfo{Name: summarizedSourceName, Kind: store.SourceAggregated}, metadata
	}

	if !ok {
		return store.SourceInfo{Name: unknownSourceName}, metadata
	}

	return info, metadata
}

// sourceOf returns the source of raw, the source of a point (FR-9): a string is the name of a source
// without device model, and an object gives its name and its identifier as the bundle id. It returns
// false for a missing source, or one without name.
func sourceOf(raw json.RawMessage) (store.SourceInfo, bool) {
	var name string
	if json.Unmarshal(raw, &name) == nil {
		return store.SourceInfo{Name: name}, name != ""
	}

	var object struct {
		Name       string `json:"name"`
		Identifier string `json:"identifier"`
	}

	if json.Unmarshal(raw, &object) != nil || object.Name == "" {
		return store.SourceInfo{}, false
	}

	return store.SourceInfo{Name: object.Name, BundleID: object.Identifier}, true
}

// encode returns metadata as a JSON object, nil when it is empty.
func encode(metadata map[string]json.RawMessage) json.RawMessage {
	if len(metadata) == 0 {
		return nil
	}

	return mustMarshal(metadata)
}

// mustMarshal returns v in JSON. v is a string or a map of JSON values, which always encode.
func mustMarshal(v any) json.RawMessage {
	data, err := json.Marshal(v)
	if err != nil {
		panic(fmt.Sprintf("encode metadata: %v", err))
	}

	return data
}

// parseDate parses a date of the app, in the offset that it gives.
func parseDate(date string) (time.Time, error) {
	t, err := time.ParseInLocation(dateLayout, date, time.UTC)
	if err != nil {
		return time.Time{}, fmt.Errorf("parse date: %w", err)
	}

	return t, nil
}

// formatTime returns t as an RFC 3339 string with its offset, as the pipeline reads it.
func formatTime(t time.Time) string {
	return t.Format(time.RFC3339Nano)
}

// point is a data point of a metric, by field.
type point map[string]json.RawMessage

// has reports whether p has the field key, and that it is not null.
func (p point) has(key string) bool {
	raw, ok := p[key]

	return ok && string(raw) != "null"
}

// number returns the field key of p, and false unless it is a number.
func (p point) number(key string) (float64, bool) {
	var v *float64
	if json.Unmarshal(p[key], &v) != nil || v == nil {
		return 0, false
	}

	return *v, true
}

// text returns the field key of p, and false unless it is a string.
func (p point) text(key string) (string, bool) {
	var v *string
	if json.Unmarshal(p[key], &v) != nil || v == nil {
		return "", false
	}

	return *v, true
}

// metric reads a metric of the metrics section, and yields the records of its points, one point at
// a time, so that a metric of any size is never held in memory. Its points are read where they are
// when its name and units come before them, as the app writes them, and once the metric is read
// otherwise. A metric that is not an object, without name, or whose data is not an array, is an
// invalid record at its position.
func (r *reader) metric(ctx context.Context) error {
	from := r.dec.InputOffset()

	tok, err := r.dec.Token()
	if err != nil {
		return readError(err)
	}

	if tok != json.Delim('{') {
		return r.notAMetric(ctx, from, tok)
	}

	position := r.dec.InputOffset() - 1

	var (
		name, units       *string
		nameInvalid       bool
		deferred          = int64(-1)
		dataInvalid, read bool
	)

	for r.dec.More() {
		tok, err := r.dec.Token()
		if err != nil {
			return readError(err)
		}

		switch key := tok.(string); {
		case key == "name" && name == nil && !nameInvalid:
			name, nameInvalid, err = r.text()
		case key == "units" && units == nil:
			units, _, err = r.text()
		case key == "data" && !read && deferred < 0 && !dataInvalid:
			read, deferred, dataInvalid, err = r.data(ctx, name, units)
		default:
			err = skip(ctx, r.dec)
		}

		if err != nil {
			return err
		}
	}

	if _, err := r.dec.Token(); err != nil {
		return readError(err)
	}

	switch {
	case name == nil:
		return r.emit(invalidMetric(position, "metric has no name"))
	case dataInvalid:
		return r.emit(invalidMetric(position, "data of metric "+*name+" is not an array"))
	case deferred >= 0:
		return r.deferredPoints(ctx, deferred, r.d.metricOf(*name, deref(units)))
	default:
		return nil
	}
}

// notAMetric reads past a metric that is not an object, whose first token tok the decoder read from
// the offset from on, and yields it as an invalid record at its position.
func (r *reader) notAMetric(ctx context.Context, from int64, tok json.Token) error {
	position := r.dec.InputOffset() - 1

	if _, ok := tok.(json.Delim); ok {
		// An array, read past to its end.
		if err := skipRest(ctx, r.dec); err != nil {
			return err
		}
	} else {
		var err error
		if position, err = valueStart(r.payload, from); err != nil {
			return err
		}
	}

	return r.emit(invalidMetric(position, "metric is not an object"))
}

// text reads a value that should be a string: it returns it, or true when it is another value.
func (r *reader) text() (*string, bool, error) {
	var raw json.RawMessage
	if err := r.dec.Decode(&raw); err != nil {
		return nil, false, readError(err)
	}

	var s string
	if json.Unmarshal(raw, &s) != nil {
		return nil, true, nil
	}

	return &s, false, nil
}

// data reads the data of a metric of name and units, so far as known: its points, at once, when both
// are known, and otherwise past it, returning its offset to read its points once they are. It
// reports a data that is not an array, and reads past null.
func (r *reader) data(ctx context.Context, name, units *string) (read bool, deferred int64, invalid bool, err error) {
	tok, err := r.dec.Token()
	if err != nil {
		return false, -1, false, readError(err)
	}

	switch tok {
	case json.Delim('['):
	case json.Delim('{'):
		return false, -1, true, skipRest(ctx, r.dec)
	case nil:
		return false, -1, false, nil
	default:
		return false, -1, true, nil
	}

	if name != nil && units != nil {
		return true, -1, false, r.points(ctx, r.dec, 0, r.d.metricOf(*name, *units))
	}

	offset := r.dec.InputOffset() - 1

	return false, offset, false, skipRest(ctx, r.dec)
}

// deferredPoints reads the points of m from the array at offset of the payload.
func (r *reader) deferredPoints(ctx context.Context, offset int64, m metric) error {
	dec := json.NewDecoder(io.NewSectionReader(r.payload, offset, math.MaxInt64-offset))
	if _, err := dec.Token(); err != nil {
		return readError(err)
	}

	return r.points(ctx, dec, offset, m)
}

// points reads the points of m from dec, past the opening bracket of their array, to its closing
// bracket, and yields their records. A point is at the offset base plus its offset in dec, and the
// records of a point are at that position, then at the next ones, which fall inside the point.
func (r *reader) points(ctx context.Context, dec *json.Decoder, base int64, m metric) error {
	for dec.More() {
		if err := ctx.Err(); err != nil {
			return fmt.Errorf("read points of metric: %w", err)
		}

		var raw json.RawMessage
		if err := dec.Decode(&raw); err != nil {
			return readError(err)
		}

		position := base + dec.InputOffset() - int64(len(raw))

		for i, record := range r.d.records(m, raw) {
			record.Position = position + int64(i)

			if err := r.emit(record); err != nil {
				return err
			}
		}
	}

	if _, err := dec.Token(); err != nil {
		return readError(err)
	}

	return nil
}

// emit yields record, and returns errStopped once the consumer stops the read.
func (r *reader) emit(record ingest.Record) error {
	if !r.yield(record, nil) {
		return errStopped
	}

	return nil
}

// invalidMetric returns the invalid record of a metric at position, for reason.
func invalidMetric(position int64, reason string) ingest.Record {
	return ingest.Record{Position: position, Invalid: &ingest.Invalid{Of: ingest.SampleRecord, Reason: reason}}
}

// valueStart returns the offset of the first byte of payload from the offset from on that is not
// whitespace or a separator: the start of the value that a decoder read from there.
func valueStart(payload io.ReaderAt, from int64) (int64, error) {
	buf := make([]byte, 64)

	for {
		n, err := payload.ReadAt(buf, from)

		for i, c := range buf[:n] {
			switch c {
			case ' ', '\t', '\n', '\r', ',', ':':
			default:
				return from + int64(i), nil
			}
		}

		if err != nil {
			return 0, readError(err)
		}

		from += int64(n)
	}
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

// deref returns *s, or the empty string for nil.
func deref(s *string) string {
	if s == nil {
		return ""
	}

	return *s
}
