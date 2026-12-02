package healthautoexport

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"strconv"
	"strings"
	"time"

	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/store"
)

// locationTypes are the location types of the locations of a workout, compared as received: any
// other location is unknown (FR-10).
var locationTypes = map[string]store.LocationType{
	"Indoor":     store.LocationIndoor,
	"Outdoor":    store.LocationOutdoor,
	"Pool":       store.LocationPool,
	"Open Water": store.LocationOpenWater,
}

// workoutSeries are the identifiers of the types of the time series of a workout that are stored, by
// their key in the workout: the discrete types (FR-11). The series of cumulative types, such as
// stepCount, are the samples that the metrics automation and the XML import bring, and are not
// read.
var workoutSeries = map[string]string{
	"heartRateData":     heartRateType,
	"heartRateRecovery": heartRateType,
	"cyclingCadence":    "HKQuantityTypeIdentifierCyclingCadence",
	"cyclingPower":      "HKQuantityTypeIdentifierCyclingPower",
	"cyclingSpeed":      "HKQuantityTypeIdentifierCyclingSpeed",
}

// quantity is a quantity of a workout, as the app writes it.
type quantity struct {
	Qty   *float64 `json:"qty"`
	Units string   `json:"units"`
}

// workoutFields are the fields of a workout of export version 2 that Verve stores (FR-10). The
// other fields are left out.
type workoutFields struct {
	ID                 string    `json:"id"`
	Name               string    `json:"name"`
	Start              string    `json:"start"`
	End                string    `json:"end"`
	Duration           *float64  `json:"duration"`
	Location           string    `json:"location"`
	IsIndoor           *bool     `json:"isIndoor"`
	Distance           *quantity `json:"distance"`
	ActiveEnergyBurned *quantity `json:"activeEnergyBurned"`
	TotalEnergy        *quantity `json:"totalEnergy"`
	ElevationUp        *quantity `json:"elevationUp"`
	ElevationDown      *quantity `json:"elevationDown"`
	HeartRate          *struct {
		Avg *quantity `json:"avg"`
		Max *quantity `json:"max"`
	} `json:"heartRate"`
	AvgHeartRate *quantity                  `json:"avgHeartRate"`
	MaxHeartRate *quantity                  `json:"maxHeartRate"`
	Temperature  *quantity                  `json:"temperature"`
	Humidity     *quantity                  `json:"humidity"`
	Intensity    *quantity                  `json:"intensity"`
	Metadata     map[string]json.RawMessage `json:"metadata"`
	// Route holds the points of the route, each read on its own, so that an unreadable point leaves
	// the route out rather than the workout.
	Route []json.RawMessage `json:"route"`
}

// routePoint is a point of the route of a workout, by field. courseAccuracy and speedAccuracy are
// left out, since a stored route has no place for them.
type routePoint struct {
	Latitude           *float64 `json:"latitude"`
	Longitude          *float64 `json:"longitude"`
	Altitude           *float64 `json:"altitude"`
	Speed              *float64 `json:"speed"`
	Course             *float64 `json:"course"`
	HorizontalAccuracy *float64 `json:"horizontalAccuracy"`
	VerticalAccuracy   *float64 `json:"verticalAccuracy"`
	Timestamp          string   `json:"timestamp"`
}

// workoutRecords returns the records of raw, a workout of export version 2, at their offsets in raw:
// the workout at 0, then a point for each item of its stored series, in the order of the payload
// (FR-10 and FR-11). An invalid workout is an invalid record, whose series, which stand on their
// own, follow it, unless it is not an object.
func (d *pointDecoder) workoutRecords(raw json.RawMessage) []ingest.Record {
	if !isObject(raw) {
		return []ingest.Record{invalidWorkout("workout is not an object")}
	}

	// The source is read on its own, so that the series of an invalid workout keep it. A member of
	// any value decodes into json.RawMessage.
	var members struct {
		Source json.RawMessage `json:"source"`
	}
	if err := json.Unmarshal(raw, &members); err != nil {
		return []ingest.Record{invalidWorkout(fieldError(err))}
	}

	source := sourceOrUnknown(members.Source)

	return append([]ingest.Record{d.workoutRecord(raw, source)}, seriesRecords(raw, source)...)
}

// workoutRecord returns the record of raw, a workout on source: the workout, with a warning when it
// lost its route, or an invalid record.
func (d *pointDecoder) workoutRecord(raw json.RawMessage, source store.SourceInfo) ingest.Record {
	var f workoutFields
	if err := json.Unmarshal(raw, &f); err != nil {
		return invalidWorkout(fieldError(err))
	}

	w, warning, reason := d.workout(f, source)
	if reason != "" {
		return invalidWorkout(reason)
	}

	return ingest.Record{Workout: w, Warning: warning}
}

// workout returns the workout of f on source, with the warning of the route points that it dropped,
// or the reason of an invalid workout.
func (d *pointDecoder) workout(f workoutFields, source store.SourceInfo) (w *ingest.Workout, warning, reason string) {
	start, ok := parseDate(f.Start)
	end, endOK := parseDate(f.End)

	if !ok || !endOK {
		return nil, "", "workout has no start and end that are dates of the app"
	}

	w = &ingest.Workout{
		UUID:         f.ID,
		ActivityType: d.activityType(f.Name),
		Start:        formatTime(start),
		End:          formatTime(end),
		Indoor:       f.IsIndoor,
		LocationType: store.LocationUnknown,
		Source:       source,
	}

	if location, ok := locationTypes[f.Location]; ok {
		w.LocationType = location
	}

	if f.Duration != nil {
		w.Duration = &ingest.Quantity{Value: *f.Duration, Unit: "s"}
	}

	if w.Totals, reason = workoutTotals(f); reason != "" {
		return nil, "", reason
	}

	metadata, reason := workoutMetadata(f)
	if reason != "" {
		return nil, "", reason
	}

	w.Metadata = encode(metadata)
	w.Route, warning = workoutRoute(f.Route, start, end)

	return w, warning, ""
}

// activityType returns the identifier of the activity type that the catalog lists name for, and
// name as received when it lists none, which the pipeline stores as other with a warning (FR-10).
func (d *pointDecoder) activityType(name string) string {
	if activity, ok := d.activities.ByHAEName(name); ok {
		return activity.Identifier
	}

	return name
}

// workoutTotals returns the totals of the workout of f, in the units of HealthKit, or the reason of
// an invalid workout. The heart rate is the one of heartRate, or else the one of avgHeartRate and
// maxHeartRate.
func workoutTotals(f workoutFields) (ingest.WorkoutTotals, string) {
	type heartRate struct {
		name string
		q    *quantity
	}

	avg, maximum := heartRate{"avgHeartRate", f.AvgHeartRate}, heartRate{"maxHeartRate", f.MaxHeartRate}

	if f.HeartRate != nil && f.HeartRate.Avg != nil {
		avg = heartRate{"heartRate.avg", f.HeartRate.Avg}
	}

	if f.HeartRate != nil && f.HeartRate.Max != nil {
		maximum = heartRate{"heartRate.max", f.HeartRate.Max}
	}

	var t ingest.WorkoutTotals

	for _, total := range []struct {
		name string
		in   *quantity
		out  **ingest.Quantity
	}{
		{name: "distance", in: f.Distance, out: &t.Distance},
		{name: "activeEnergyBurned", in: f.ActiveEnergyBurned, out: &t.ActiveEnergy},
		{name: "totalEnergy", in: f.TotalEnergy, out: &t.TotalEnergy},
		{name: "elevationUp", in: f.ElevationUp, out: &t.ElevationAscended},
		{name: "elevationDown", in: f.ElevationDown, out: &t.ElevationDescended},
		{name: avg.name, in: avg.q, out: &t.AvgHeartRate},
		{name: maximum.name, in: maximum.q, out: &t.MaxHeartRate},
	} {
		if total.in == nil {
			continue
		}

		if total.in.Qty == nil {
			return ingest.WorkoutTotals{}, "workout has " + total.name + " without qty"
		}

		unit, isPercent := unitOf(total.in.Units)
		*total.out = &ingest.Quantity{Value: fromPercent(*total.in.Qty, isPercent), Unit: unit}
	}

	return t, ""
}

// The metadata keys of an XML workout that hold the weather and the intensity of a workout (FR-10).
const (
	metadataTemperature = "HKWeatherTemperature"
	metadataHumidity    = "HKWeatherHumidity"
	metadataAverageMETs = "HKAverageMETs"
)

// workoutMetadata returns the metadata of the workout of f: the entries of its metadata, and its
// temperature, humidity and intensity under the keys of an XML workout, each a string of its
// quantity and its unit as the XML export writes them, such as 6.5 degC. The XML export writes a
// humidity of 83.42 percent as 8342 %, so a humidity in percent is multiplied by 100. It returns the
// reason of an invalid workout instead, for one of them without qty.
func workoutMetadata(f workoutFields) (map[string]json.RawMessage, string) {
	metadata := maps.Clone(f.Metadata)
	if metadata == nil {
		metadata = make(map[string]json.RawMessage)
	}

	for _, entry := range []struct {
		name, key string
		q         *quantity
	}{
		{name: "temperature", key: metadataTemperature, q: f.Temperature},
		{name: "humidity", key: metadataHumidity, q: f.Humidity},
		{name: "intensity", key: metadataAverageMETs, q: f.Intensity},
	} {
		if entry.q == nil {
			continue
		}

		if entry.q.Qty == nil {
			return nil, "workout has " + entry.name + " without qty"
		}

		qty := *entry.q.Qty
		if entry.key == metadataHumidity && entry.q.Units == percent {
			qty *= 100
		}

		value := strings.TrimSpace(strconv.FormatFloat(qty, 'f', -1, 64) + " " + entry.q.Units)
		metadata[entry.key] = mustMarshal(value)
	}

	return metadata, ""
}

// workoutRoute returns the route of points, the points of the route of a workout from start to end,
// nil when it has none, with a warning when it is not stored whole, as the XML import does with a
// route file (FR-6 of XML import). A point that is not an object, or without coordinates or a
// timestamp that is a date of the app, leaves the whole route out, and the points outside the
// workout are dropped, so that the pipeline does not refuse the workout.
func workoutRoute(points []json.RawMessage, start, end time.Time) ([]ingest.RoutePoint, string) {
	var (
		route   []ingest.RoutePoint
		dropped int
	)

	for i, raw := range points {
		var p routePoint
		err := json.Unmarshal(raw, &p)
		at, ok := parseDate(p.Timestamp)

		if err != nil || !isObject(raw) || p.Latitude == nil || p.Longitude == nil || !ok {
			return nil, fmt.Sprintf("route point %d has no latitude, longitude or timestamp that is a date of the app, "+
				"so the route is left out", i)
		}

		if at.Before(start) || at.After(end) {
			dropped++

			continue
		}

		route = append(route, ingest.RoutePoint{
			Time:               formatTime(at),
			Latitude:           *p.Latitude,
			Longitude:          *p.Longitude,
			Altitude:           p.Altitude,
			Speed:              p.Speed,
			Course:             p.Course,
			HorizontalAccuracy: p.HorizontalAccuracy,
			VerticalAccuracy:   p.VerticalAccuracy,
		})
	}

	switch dropped {
	case 0:
		return route, ""
	case 1:
		return route, "1 route point outside the workout is dropped"
	default:
		return route, fmt.Sprintf("%d route points outside the workout are dropped", dropped)
	}
}

// seriesRecords returns the points of the stored series of raw, a workout, on source, the source of
// the workout, at their offsets in raw, in the order of the payload. The other members of the
// workout are read past.
func seriesRecords(raw json.RawMessage, source store.SourceInfo) []ingest.Record {
	dec := json.NewDecoder(bytes.NewReader(raw))
	if _, err := dec.Token(); err != nil {
		return nil
	}

	var records []ingest.Record

	for dec.More() {
		tok, err := dec.Token()
		if err != nil {
			return records
		}

		var value json.RawMessage
		if err := dec.Decode(&value); err != nil {
			return records
		}

		name, _ := tok.(string)
		if typ, ok := workoutSeries[name]; ok {
			s := series{name: name, typ: typ, source: source}
			records = append(records, s.records(value, dec.InputOffset()-int64(len(value)))...)
		}
	}

	return records
}

// series is a stored time series of a workout.
type series struct {
	// name is its key in the workout, such as heartRateData, and typ the identifier of its type.
	name, typ string
	// source is the source of its workout.
	source store.SourceInfo
}

// records returns the points of the items of value, the array of s at offset, each at the offset of
// its item. A series that is not an array is an invalid record at offset, and a null one has no
// points.
func (s series) records(value json.RawMessage, offset int64) []ingest.Record {
	switch {
	case string(value) == "null":
		return nil
	case value[0] != '[':
		return []ingest.Record{s.invalid(offset, s.name+" of a workout is not an array")}
	}

	dec := json.NewDecoder(bytes.NewReader(value))
	if _, err := dec.Token(); err != nil {
		return nil
	}

	var records []ingest.Record

	for dec.More() {
		var item json.RawMessage
		if err := dec.Decode(&item); err != nil {
			return records
		}

		position := offset + dec.InputOffset() - int64(len(item))
		records = append(records, s.point(position, item))
	}

	return records
}

// point returns the record of item, an item of s at position: a pre-aggregated point on the source
// of the workout, an instant at its date, of Min, Avg and Max for heart rate, and of qty otherwise.
// It returns an invalid record for an item that is not an object, or lacks its value or its date.
func (s series) point(position int64, item json.RawMessage) ingest.Record {
	var p point
	if json.Unmarshal(item, &p) != nil || p == nil {
		return s.invalid(position, "item of "+s.name+" of a workout is not an object")
	}

	isHeartRate := s.typ == heartRateType

	key := "qty"
	if isHeartRate {
		key = "Avg"
	}

	value, ok := p.number(key)
	if !ok {
		return s.invalid(position, "item of "+s.name+" of a workout has no "+key)
	}

	date, _ := p.text("date")

	at, ok := parseDate(date)
	if !ok {
		return s.invalid(position, "item of "+s.name+" of a workout has no date in the format yyyy-MM-dd HH:mm:ss Z")
	}

	units, _ := p.text("units")
	unit, isPercent := unitOf(units)

	sample := &ingest.QuantitySample{
		Type: s.typ, Start: formatTime(at), End: formatTime(at), Value: fromPercent(value, isPercent), Unit: unit,
		PreAggregated: true, Source: s.source,
	}

	if isHeartRate {
		if minimum, ok := p.number("Min"); ok {
			sample.Min = new(fromPercent(minimum, isPercent))
		}

		if maximum, ok := p.number("Max"); ok {
			sample.Max = new(fromPercent(maximum, isPercent))
		}
	}

	return ingest.Record{Position: position, Quantity: sample}
}

// invalid returns the invalid record of s at position, for reason.
func (s series) invalid(position int64, reason string) ingest.Record {
	return ingest.Record{Position: position, Invalid: &ingest.Invalid{Of: ingest.SampleRecord, Type: s.typ, Reason: reason}}
}

// invalidWorkout returns the record of an invalid workout, for reason.
func invalidWorkout(reason string) ingest.Record {
	return ingest.Record{Invalid: &ingest.Invalid{Of: ingest.WorkoutRecord, Reason: reason}}
}

// fieldError returns the reason of an invalid workout whose fields fail to decode with err, which
// names the field of the wrong type, never its value.
func fieldError(err error) string {
	if typeErr, ok := errors.AsType[*json.UnmarshalTypeError](err); ok && typeErr.Field != "" {
		return fmt.Sprintf("workout has %s of the wrong type", typeErr.Field)
	}

	return "workout has a field of the wrong type"
}
