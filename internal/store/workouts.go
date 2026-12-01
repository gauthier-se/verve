package store

import (
	"context"
	"encoding/json"
	"time"
)

// ConflictUpdate is the conflict rule of a workout with an external id (FR-1 of Deduplication and
// source priority). When a field of the stored workout differs, the import id aside, it replaces
// every field but the id, so that its route stays attached, and the workout is updated. Otherwise
// the stored workout stays as it is, and the workout is a duplicate. Samples do not take it.
const ConflictUpdate ConflictRule = "update"

// LocationType is where a workout took place.
type LocationType string

// The location types of a workout: those of a HealthKit workout session, and those of a swim.
const (
	LocationUnknown   LocationType = "unknown"
	LocationIndoor    LocationType = "indoor"
	LocationOutdoor   LocationType = "outdoor"
	LocationPool      LocationType = "pool"
	LocationOpenWater LocationType = "open_water"
)

// Known reports whether l is one of the location types.
func (l LocationType) Known() bool {
	switch l {
	case LocationUnknown, LocationIndoor, LocationOutdoor, LocationPool, LocationOpenWater:
		return true
	default:
		return false
	}
}

// WorkoutEventType is the type of an event of a workout.
type WorkoutEventType string

// The types of the events of a workout.
const (
	WorkoutEventPause   WorkoutEventType = "pause"
	WorkoutEventResume  WorkoutEventType = "resume"
	WorkoutEventLap     WorkoutEventType = "lap"
	WorkoutEventSegment WorkoutEventType = "segment"
	WorkoutEventMarker  WorkoutEventType = "marker"
)

// Known reports whether e is one of the types of the events of a workout.
func (e WorkoutEventType) Known() bool {
	switch e {
	case WorkoutEventPause, WorkoutEventResume, WorkoutEventLap, WorkoutEventSegment, WorkoutEventMarker:
		return true
	default:
		return false
	}
}

// WorkoutEvent is an event of a workout. Times are in UTC with millisecond precision. An instant
// event, such as a pause, ends when it starts.
type WorkoutEvent struct {
	Type  WorkoutEventType
	Start time.Time
	End   time.Time
}

// Workout is a workout of a user (FR-4 of Storage and aggregates). Times are in UTC with
// millisecond precision, and values in canonical units. A total that the workout lacks is nil.
type Workout struct {
	ID       int64
	UserID   int64
	SourceID int64
	Origin   Origin
	// ExternalID is the id of the workout at its origin, such as its uuid, empty when it has none.
	ExternalID string
	// Activity is the key of its activity type in the activity type catalog.
	Activity string
	Start    time.Time
	End      time.Time
	// UTCOffset is the offset of the local time where the workout was recorded, in seconds east of
	// UTC.
	UTCOffset int
	// Duration is the time of the workout in seconds, pauses excluded.
	Duration float64
	// Distance, ElevationGain and ElevationLoss are in m.
	Distance *float64
	// ActiveEnergy and TotalEnergy are in kcal.
	ActiveEnergy  *float64
	TotalEnergy   *float64
	ElevationGain *float64
	ElevationLoss *float64
	// AvgHeartRate and MaxHeartRate are in count/min.
	AvgHeartRate *float64
	MaxHeartRate *float64
	// Indoor is the indoor flag of the workout, nil when unknown.
	Indoor       *bool
	LocationType LocationType
	// Events are the events of the workout, in the order received, nil when it has none.
	Events []WorkoutEvent
	// Metadata is a JSON object, nil when the workout has none.
	Metadata json.RawMessage
	// ImportID is the import that stored the workout last. It references nothing.
	ImportID int64
	// NaturalKey is the hash that identifies the workout among those of its user.
	NaturalKey []byte
	// DuplicateOf is the id of the kept workout that the workout duplicates, 0 for a kept workout
	// (FR-11 of Deduplication and source priority). Upsert leaves it as it is.
	DuplicateOf int64
}

// Cursor returns the position of the workout in the lists of WorkoutsRepository.List.
func (w Workout) Cursor() Cursor {
	return Cursor{At: w.Start, ID: w.ID}
}

// NewWorkout is a workout to upsert, with the rule to apply when its natural key is already
// stored: ConflictUpdate or ConflictIgnore. Its ID and UserID are ignored.
type NewWorkout struct {
	Workout

	OnConflict ConflictRule
}

// UpsertOutcome is what an upsert did with a record.
type UpsertOutcome string

// The outcomes of an upsert.
const (
	OutcomeInserted  UpsertOutcome = "inserted"
	OutcomeUpdated   UpsertOutcome = "updated"
	OutcomeDuplicate UpsertOutcome = "duplicate"
)

// WorkoutUpsert is the result of the upsert of a workout: what happened to it, and the id of the
// stored workout.
type WorkoutUpsert struct {
	ID      int64
	Outcome UpsertOutcome
}

// WorkoutsQuery asks for the workouts whose start is in [From, To), most recent first, by start then
// id, after a position.
type WorkoutsQuery struct {
	From time.Time
	To   time.Time
	// After is the position of the last workout of the previous page, or zero for the first page.
	After Cursor
	// Limit is the maximum number of workouts, at least 1.
	Limit int
	// WithDuplicates includes the workouts that duplicate another, left out otherwise.
	WithDuplicates bool
}

// WorkoutsRepository stores the workouts of each user. A workout of another user is never returned.
type WorkoutsRepository interface {
	// Upsert stores workout for userID. A workout whose natural key userID has not stored yet is
	// inserted, and otherwise handled by its OnConflict rule.
	//
	// It returns ErrInvalid, and writes nothing, when the workout has an empty natural key or
	// activity, a rule other than ConflictUpdate and ConflictIgnore, an unknown origin or location
	// type, an end before its start, a negative duration, an event of an unknown type or ending
	// before its start, metadata that is not a JSON object, or a source that userID does not have.
	Upsert(ctx context.Context, userID int64, workout NewWorkout) (WorkoutUpsert, error)
	// Get returns the workout of id of userID, or ErrNotFound.
	Get(ctx context.Context, userID, id int64) (Workout, error)
	// List returns the workouts of userID that query asks for. It returns ErrInvalid when the limit
	// is below 1 or To is not after From.
	List(ctx context.Context, userID int64, query WorkoutsQuery) ([]Workout, error)
	// DeleteByKey removes the workout of userID whose natural key is key, with its route, and returns
	// it, or ErrNotFound.
	DeleteByKey(ctx context.Context, userID int64, key []byte) (Workout, error)
	// DeleteByUser removes at most limit workouts of userID, with their routes, and returns how many
	// workouts it removed. It returns ErrInvalid when limit is below 1.
	DeleteByUser(ctx context.Context, userID int64, limit int) (int64, error)

	// DeleteByScope removes at most limit workouts of userID that scope matches after the id of the
	// cursor after, by id, with their routes, and returns them sorted by id with the cursor of the last, or
	// an empty list and after once none is left, also for a scope that does not MatchesWorkouts.
	// Their duplicates stay as they are: the caller evaluates them again. It returns ErrInvalid when
	// limit is below 1 or scope is not Valid.
	DeleteByScope(ctx context.Context, userID int64, scope Scope, after ScopeCursor, limit int) ([]Workout, ScopeCursor, error)

	// DeleteByIDs removes the workouts of userID whose id is among ids, an id listed twice once,
	// with their routes, and returns them sorted by id. An id of no workout of userID is skipped.
	// Their duplicates stay as they are: the caller evaluates them again.
	DeleteByIDs(ctx context.Context, userID int64, ids []int64) ([]Workout, error)
	// ExtentOfIDs returns the extent of the workouts of userID whose id is among ids, duplicates
	// included, each counted once, an id of no workout of userID skipped.
	ExtentOfIDs(ctx context.Context, userID int64, ids []int64) (Extent, error)
	// ExtentOfScope returns the extent of the workouts of userID that scope matches, those that
	// DeleteByScope removes, the zero extent for a scope that does not MatchesWorkouts. It returns
	// ErrInvalid when scope is not Valid.
	ExtentOfScope(ctx context.Context, userID int64, scope Scope) (Extent, error)

	// SetRoute stores route as the route of the workout of workoutID of userID, replacing the one it
	// had: a workout has at most one route. It returns ErrNotFound when userID has no such workout,
	// and ErrInvalid, writing nothing, when the route has an empty encoding, a point count below 1, a
	// distance that is negative or not finite, or a bounding box out of the latitudes [-90, 90] and
	// longitudes [-180, 180] or whose minimum is above its maximum.
	SetRoute(ctx context.Context, userID, workoutID int64, route WorkoutRoute) error
	// GetRoute returns the route of the workout of workoutID of userID, or ErrNotFound when userID
	// has no such workout or it has no route.
	GetRoute(ctx context.Context, userID, workoutID int64) (WorkoutRoute, error)
	// Thumbnails returns the thumbnails of the routes of the workouts of workoutIDs, by workout id.
	// A workout without route, or that userID does not have, is skipped.
	Thumbnails(ctx context.Context, userID int64, workoutIDs []int64) ([]RouteThumbnail, error)
	// RouteBytesByUsers returns the size in bytes of the encoded routes of each user of userIDs. The
	// users without routes are left out. It returns sizes only, never a route.
	RouteBytesByUsers(ctx context.Context, userIDs []int64) (map[int64]int64, error)
	// DeleteRoutesByUser removes at most limit routes of userID, leaving their workouts, and returns
	// how many it removed. It returns ErrInvalid when limit is below 1.
	DeleteRoutesByUser(ctx context.Context, userID int64, limit int) (int64, error)

	// DeleteRoutesByScope removes at most limit routes of the workouts of userID that scope matches
	// after the id of the cursor after, by workout id, leaving the workouts, and returns how many it removed
	// with the cursor of the last of their workouts, or none and after, also for a scope that does
	// not MatchesWorkouts. It returns ErrInvalid when limit is below 1 or scope is not Valid.
	DeleteRoutesByScope(ctx context.Context, userID int64, scope Scope, after ScopeCursor, limit int) (int64, ScopeCursor, error)

	// ListStarting returns every workout of userID whose start is in [from, to), duplicates
	// included, by start then id.
	ListStarting(ctx context.Context, userID int64, from, to time.Time) ([]Workout, error)
	// ListDuplicatesOf returns the workouts of userID that duplicate a workout of keptIDs, by id.
	ListDuplicatesOf(ctx context.Context, userID int64, keptIDs []int64) ([]Workout, error)
	// SetDuplicateOf sets keptID as the kept workout that the workout of id of userID duplicates,
	// or makes it kept when keptID is 0. It returns ErrNotFound when userID has no workout of id,
	// and ErrInvalid, writing nothing, when keptID is id or not a workout of userID. Removing a
	// workout leaves its duplicates as they are: the caller evaluates them again.
	SetDuplicateOf(ctx context.Context, userID, id, keptID int64) error

	// ListOfSource returns at most limit workouts of the source of userID whose id is sourceID,
	// duplicates included, sorted by id, as a merge moves them. It returns ErrInvalid when limit is
	// below 1.
	ListOfSource(ctx context.Context, userID, sourceID int64, limit int) ([]Workout, error)
	// MoveSource moves each workout of moves, of the source of fromID of userID, to the source of
	// toID with its natural key, in order, its route and kept workout staying (FR-3 of Deduplication
	// and source priority). A workout whose new key userID has stored, a workout moved earlier in
	// moves included, is removed instead with its route, and returned as it was. Its duplicates stay
	// as they are: the caller evaluates them again.
	//
	// It returns ErrInvalid when userID has no source of toID or a key is empty, and ErrNotFound when
	// a workout of moves is not one of the source of fromID of userID, and writes nothing then.
	MoveSource(ctx context.Context, userID, fromID, toID int64, moves []Move) ([]Workout, error)
}
