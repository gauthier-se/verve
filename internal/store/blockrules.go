package store

import (
	"context"
	"time"
)

// BlockLevel is the level of a block rule (FR-4 of Deletion and block rules).
type BlockLevel string

// The levels of a block rule.
const (
	// BlockRecord blocks one sample or one workout, by its natural key.
	BlockRecord BlockLevel = "record"
	// BlockSource blocks every sample and workout of a source.
	BlockSource BlockLevel = "source"
	// BlockType blocks every sample of a type, any source.
	BlockType BlockLevel = "type"
	// BlockSourceAndType blocks the samples of a type from a source.
	BlockSourceAndType BlockLevel = "source_and_type"
)

// Name returns the name of l in the API and the audit log (FR-4 of Deletion and block rules):
// sourceAndType for BlockSourceAndType, and the value of the other levels.
func (l BlockLevel) Name() string {
	if l == BlockSourceAndType {
		return "sourceAndType"
	}

	return string(l)
}

// BlockOrigin is what created a block rule.
type BlockOrigin string

// The origins of a block rule.
const (
	BlockManual   BlockOrigin = "manual"
	BlockDeletion BlockOrigin = "deletion"
)

// RecordKind is the kind of the record of a record rule.
type RecordKind string

// The kinds of the record of a record rule.
const (
	RecordSample  RecordKind = "sample"
	RecordWorkout RecordKind = "workout"
)

// BlockedRecord is the record of a record rule: its natural key, and the fields that its key is
// computed from (FR-1 of Deduplication and source priority), so that a merge can compute it again.
// Times are in UTC with millisecond precision. It holds the value of a sample: never log it.
type BlockedRecord struct {
	Kind       RecordKind
	NaturalKey []byte
	// Activity is the activity type key of a workout, empty for a sample.
	Activity string
	Start    time.Time
	End      time.Time
	// Value is the value of a sample in the canonical unit of its type, and Category its category
	// value, empty for a quantity. Both are empty for a workout.
	Value    float64
	Category string
	// UUID is the uuid of a sample or the external id of a workout, empty when it has none.
	UUID   string
	Origin Origin
	// PreAggregated is true for a pre-aggregated point.
	PreAggregated bool
}

// BlockRule is a block rule of a user (Deletion and block rules). Times are in UTC with millisecond
// precision.
type BlockRule struct {
	ID     int64
	UserID int64
	Level  BlockLevel
	// SourceID is the source that a rule of the source or source and type level targets, or the
	// source of the record of a record rule, 0 for a type rule.
	SourceID int64
	// TypeID is the type that a rule of the type or source and type level targets, or the type of the
	// sample of a record rule, 0 for a source rule and the rule of a workout.
	TypeID int64
	// From and To bound the time range on the record start, From included and To excluded, each zero
	// when unbounded. A record rule has none.
	From   time.Time
	To     time.Time
	Origin BlockOrigin
	// Record is the record of a record rule, nil for the other levels.
	Record *BlockedRecord
	// Blocked is the number of records that the rule dropped since its creation (FR-8).
	Blocked   int64
	CreatedAt time.Time
}

// Cursor returns the position of the rule in the lists of BlockRulesRepository.List.
func (r BlockRule) Cursor() Cursor {
	return Cursor{At: r.CreatedAt, ID: r.ID}
}

// BlockRulesRepository stores the block rules of each user. A rule of another user is never
// returned, and the rules of a source are removed with it.
type BlockRulesRepository interface {
	// Create stores rule, its ID, Blocked and CreatedAt ignored, with nothing blocked and the
	// current time as its creation time, and returns it. A rule equal to one that its user has is
	// not refused: FindEqual finds it.
	//
	// It returns ErrInvalid when the rule lacks a field of its level or holds one that its level
	// has none of: a record rule has a record with a natural key, a source, a type for a sample and
	// an activity for a workout, and no time range; a source rule has a source and no type; a type
	// rule a type and no source; a source and type rule both; and only a record rule has a record.
	// It also returns ErrInvalid for an unknown level, origin, record kind or record origin, a To
	// not after From, a record that ends before it starts, a type that does not exist, or a source
	// that the user does not have.
	Create(ctx context.Context, rule BlockRule) (BlockRule, error)
	// FindEqual returns the rule of the user of rule equal to it, the first created: of the same
	// natural key for a record rule, and of the same level, source, type and time range otherwise
	// (FR-3 of Deletion and block rules). It returns ErrNotFound when there is none.
	FindEqual(ctx context.Context, rule BlockRule) (BlockRule, error)
	// ListForBatch returns the rules of userID that a batch of records of the natural keys keys
	// applies (FR-6): every rule of the source, type and source and type levels, and the record
	// rules whose natural key is among keys, sorted by id.
	ListForBatch(ctx context.Context, userID int64, keys [][]byte) ([]BlockRule, error)
	// AddBlocked adds to the blocked count of each rule of counts, by id, its count, in one
	// transaction (FR-8). It returns ErrNotFound when userID has no rule of one of the ids, and adds
	// nothing then.
	AddBlocked(ctx context.Context, userID int64, counts map[int64]int64) error
	// ListOfSource returns the rules of the source of userID whose id is sourceID, sorted by id, as
	// a merge moves them, or an empty list, also for a source that userID does not have.
	ListOfSource(ctx context.Context, userID, sourceID int64) ([]BlockRule, error)
	// MoveSource moves every rule of the source of fromID of userID to the source of toID, in one
	// transaction, in id order (FR-3 of Deduplication and source priority). A record rule takes the
	// natural key that its move of moves gives it, and keeps its key when moves leave it out. A
	// moved rule equal to a rule of userID that is not of the source of fromID, as FindEqual tells,
	// is removed, and its blocked count added to that one.
	//
	// It returns ErrInvalid when userID has no source of toID or a key is empty, and ErrNotFound
	// when a move names no record rule of the source of fromID of userID, and moves nothing then.
	MoveSource(ctx context.Context, userID, fromID, toID int64, moves []Move) error
	// List returns the rules of userID newest first, by creation time then id, at most page.Limit of
	// them, after page.After, as the rules page lists them (FR-8). It returns ErrInvalid for a limit
	// below 1.
	List(ctx context.Context, userID int64, page PageRequest) ([]BlockRule, error)
	// Get returns the rule of userID whose id is id, or ErrNotFound, also for a rule of another user.
	Get(ctx context.Context, userID, id int64) (BlockRule, error)
	// Delete removes the rule of userID whose id is id, restoring nothing (FR-9). It returns
	// ErrNotFound, also for a rule of another user, and removes nothing then.
	Delete(ctx context.Context, userID, id int64) error
}
