package ingest

import (
	"encoding/json"

	"github.com/gauthier-se/verve/internal/store"
)

// The normalized records of FR-1 of Ingestion pipeline: what adapters produce, whatever their
// payload format. Identifiers, units and times are as received. A time is an RFC 3339 string with
// an offset, a unit a HealthKit unit string of the Units table of docs/architecture.md.

// Quantity is a value in a unit, as received.
type Quantity struct {
	Value float64
	Unit  string
}

// QuantitySample is a quantity sample, as an adapter produces it.
type QuantitySample struct {
	// UUID is the HealthKit uuid of the sample, empty when it has none.
	UUID string
	// Type is the identifier of the type, such as HKQuantityTypeIdentifierHeartRate or a Health
	// Auto Export name.
	Type  string
	Start string
	// End equals Start for an instant.
	End   string
	Value float64
	Unit  string
	// Min and Max are those of a pre-aggregated point, in Unit, nil for other samples.
	Min, Max *float64
	// PreAggregated is true for a point that summarizes the samples of its time range, such as a
	// summarized Health Auto Export point: a later point of the same type, source and times replaces
	// it.
	PreAggregated bool
	Source        store.SourceInfo
	// Metadata is a JSON object, nil when the sample has none.
	Metadata json.RawMessage
}

// CategorySample is a category sample, as an adapter produces it.
type CategorySample struct {
	// UUID is the HealthKit uuid of the sample, empty when it has none.
	UUID string
	// Type is the identifier of the type, such as HKCategoryTypeIdentifierSleepAnalysis.
	Type  string
	Start string
	// End equals Start for an instant.
	End string
	// Value is the identifier of the category value, such as
	// HKCategoryValueSleepAnalysisAsleepCore.
	Value    string
	Source   store.SourceInfo
	Metadata json.RawMessage
}

// Workout is a workout with its events and its route, as an adapter produces it.
type Workout struct {
	// UUID is the id of the workout at its origin, such as its HealthKit uuid, empty when it has
	// none.
	UUID string
	// ActivityType is the identifier of the activity type, such as HKWorkoutActivityTypeRunning.
	ActivityType string
	Start        string
	End          string
	// Duration is the time of the workout without its pauses, nil when the adapter lacks it.
	Duration *Quantity
	Totals   WorkoutTotals
	// Indoor is the indoor flag of the workout, nil when unknown.
	Indoor *bool
	// LocationType is the location type of the workout, empty when the adapter has none: the
	// pipeline then takes the one of its indoor flag.
	LocationType store.LocationType `json:",omitempty"`
	Source       store.SourceInfo
	Metadata     json.RawMessage
	// Events are the events of the workout, in the order received.
	Events []WorkoutEvent
	// Route is the route of the workout, in time order, nil when it has none.
	Route []RoutePoint
}

// WorkoutTotals are the totals of a workout, each nil when the workout lacks it.
type WorkoutTotals struct {
	Distance           *Quantity
	ActiveEnergy       *Quantity
	TotalEnergy        *Quantity
	ElevationAscended  *Quantity
	ElevationDescended *Quantity
	AvgHeartRate       *Quantity
	MaxHeartRate       *Quantity
}

// WorkoutEvent is an event of a workout, as received.
type WorkoutEvent struct {
	// Type is the identifier of the event type, such as HKWorkoutEventTypePause.
	Type  string
	Start string
	// End equals Start for an instant event.
	End string
}

// RoutePoint is a point of the route of a workout, as CoreLocation gives it. An optional field is
// nil when the adapter lacks it.
type RoutePoint struct {
	Time string
	// Latitude and Longitude are in degrees.
	Latitude, Longitude float64
	// Altitude is in meters.
	Altitude *float64
	// Speed is in meters per second.
	Speed *float64
	// Course is in degrees from true north.
	Course *float64
	// HorizontalAccuracy and VerticalAccuracy are in meters.
	HorizontalAccuracy, VerticalAccuracy *float64
}

// Deletion is a uuid deleted at the source, which removes the records of that uuid (FR-8 of
// Ingestion pipeline).
type Deletion struct {
	UUID string
}

// RecordKind is what a record of a payload is.
type RecordKind string

// The kinds of records.
const (
	SampleRecord   RecordKind = "sample"
	WorkoutRecord  RecordKind = "workout"
	DeletionRecord RecordKind = "deletion"
)

// Invalid is a record that its adapter found invalid while reading it, such as a sample with a
// field of the wrong type.
type Invalid struct {
	Of RecordKind
	// Type is the type identifier of a sample, empty when it has none and for other kinds.
	Type string
	// Reason is the reason for the sample error message of the report, never a value.
	Reason string
}

// Unsupported is a record of data that Verve does not store, which the payload names by an
// identifier of its own, such as an ActivitySummary element of the XML export. It counts as
// received and unsupported under its identifier, as a sample of an unsupported type does (FR-3 of
// Ingestion pipeline).
type Unsupported struct {
	Identifier string
	// Reason is the reason for the sample error message of the report, such as how to change what
	// sends the record, never a value, empty for a record that needs none.
	Reason string
}

// Characteristics are the characteristics of the user that a payload holds, such as the Me element
// of the XML export, which prefill their profile (FR-9 of User preferences and profile). An empty
// field leaves the field of the profile as it is.
type Characteristics struct {
	// DateOfBirth is the date of birth as received, such as 1990-06-15, empty when the payload has
	// none.
	DateOfBirth string
	// Sex is the sex of the profile, female, male or not_specified, empty when the payload has none
	// or one that leaves the profile as it is, such as a sex that is not set.
	Sex string
}

// Record is a normalized record of a payload at its position: exactly one of Quantity, Category,
// Workout, Deletion, Invalid, Unsupported and Characteristics is set.
type Record struct {
	// Position is where the record is in its payload, defined by the adapter, such as its index or
	// its byte offset. The positions of a payload increase strictly, and are the same on every run
	// of it, so that a resumed run skips the records before the position it stored (FR-5 of
	// Ingestion pipeline).
	Position    int64
	Quantity    *QuantitySample
	Category    *CategorySample
	Workout     *Workout
	Deletion    *Deletion
	Invalid     *Invalid
	Unsupported *Unsupported
	// Characteristics is a record of the characteristics of the user, which counts nowhere in the
	// report of its import.
	Characteristics *Characteristics `json:",omitempty"`
	// Warning names a detail that the adapter dropped from a record it read, such as the route
	// points of a workout outside its time range, never a value, empty when there is none. A stored
	// record with a warning counts under warnings (FR-3 of Ingestion pipeline).
	Warning string
}
