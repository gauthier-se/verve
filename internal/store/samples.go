package store

import (
	"context"
	"encoding/json"
	"time"
)

// Origin is the way the data of an import arrived (FR-9 of Ingestion pipeline).
type Origin string

// The origins of an import.
const (
	OriginXML    Origin = "xml"
	OriginHAE    Origin = "hae"
	OriginNative Origin = "native"
	OriginCLI    Origin = "cli"
)

// Known reports whether o is one of the origins of an import.
func (o Origin) Known() bool {
	switch o {
	case OriginXML, OriginHAE, OriginNative, OriginCLI:
		return true
	default:
		return false
	}
}

// ConflictRule is what an upsert does with a sample whose natural key is already stored (FR-1 of
// Deduplication and source priority).
type ConflictRule string

// The conflict rules of a sample.
const (
	// ConflictIgnore keeps the stored sample: the sample is a duplicate.
	ConflictIgnore ConflictRule = "ignore"
	// ConflictUpdateIfChanged replaces the value, min, max and category value of the stored sample
	// when one of them differs: the sample is then updated, and otherwise a duplicate.
	ConflictUpdateIfChanged ConflictRule = "update_if_changed"
	// ConflictReplace replaces the value, min and max of the stored sample: the sample is updated.
	ConflictReplace ConflictRule = "replace"
)

// Known reports whether r is one of the conflict rules of a sample.
func (r ConflictRule) Known() bool {
	switch r {
	case ConflictIgnore, ConflictUpdateIfChanged, ConflictReplace:
		return true
	default:
		return false
	}
}

// Sample is a quantity or category sample of a user (FR-3 of Storage and aggregates). Times are in
// UTC with millisecond precision.
type Sample struct {
	ID       int64
	UserID   int64
	TypeID   int64
	SourceID int64
	Start    time.Time
	End      time.Time
	// UTCOffset is the offset of the local time where the sample was recorded, in seconds east of
	// UTC.
	UTCOffset int
	// Value is in the canonical unit of the type.
	Value float64
	// Min and Max are those of a pre-aggregated point, nil for other samples.
	Min *float64
	Max *float64
	// Category is the key of the category value of a category sample, empty for a quantity.
	Category string
	Origin   Origin
	// ImportID is the import that stored the sample. It references nothing.
	ImportID int64
	// UUID is the external uuid of the sample, empty when it has none.
	UUID string
	// NaturalKey is the hash that identifies the sample among those of its user. The natural key of
	// a sample with a uuid is derived from the uuid.
	NaturalKey []byte
	// Metadata is a JSON object, nil when the sample has none.
	Metadata json.RawMessage
}

// Cursor returns the position of the sample in the lists of SamplesRepository.List.
func (s Sample) Cursor() Cursor {
	return Cursor{At: s.Start, ID: s.ID}
}

// NewSample is a sample to upsert, with the rule to apply when its natural key is already stored.
// Its ID and UserID are ignored.
type NewSample struct {
	Sample

	OnConflict ConflictRule
}

// UpsertResult counts the samples of an upsert by what happened to them.
type UpsertResult struct {
	Inserted   int
	Updated    int
	Duplicates int
}

// SampleStats is the data availability of a user for a type: the first and last start of their
// samples, and how many there are.
type SampleStats struct {
	TypeID  int64
	FirstAt time.Time
	LastAt  time.Time
	Count   int64
}

// SamplesQuery asks for the samples of a type whose start is in [From, To), sorted oldest first, by
// start then id, after a position.
type SamplesQuery struct {
	TypeID int64
	From   time.Time
	To     time.Time
	// After is the position of the last sample of the previous page, or zero for the first page.
	After Cursor
	// Limit is the maximum number of samples, at least 1.
	Limit int
}

// Scope is what a deletion of a scope removes (FR-1 of Deletion and block rules): the records of a
// source, of a type, or of a source and type, whose start is in [From, To). A zero SourceID or
// TypeID leaves the scope without it, and a zero From or To leaves the range unbounded on that side.
type Scope struct {
	SourceID int64
	TypeID   int64
	From     time.Time
	To       time.Time
}

// Valid reports whether s has a source or a type, and a To after its From when it has both bounds.
func (s Scope) Valid() bool {
	if s.SourceID == 0 && s.TypeID == 0 {
		return false
	}

	return s.From.IsZero() || s.To.IsZero() || s.To.After(s.From)
}

// MatchesWorkouts reports whether s can match workouts: a workout has no type, so that only a scope
// with a source and no type matches workouts, so that what it removes is what its source rule
// blocks (FR-1 and FR-4 of Deletion and block rules).
func (s Scope) MatchesWorkouts() bool {
	return s.SourceID != 0 && s.TypeID == 0
}

// ScopeCursor is a position in the order that a deletion of a scope with a source removes the
// records of the source: its samples by type then id, and its workouts and their routes by id, with
// no type. Each batch of a run starts after the cursor of the last record that the previous batch
// removed, so that it reads none of the records of the source before it again, those out of the
// range of the scope included (FR-7 of Deletion and block rules). The zero cursor is before every
// record.
type ScopeCursor struct {
	TypeID int64
	ID     int64
}

// Extent is what a deletion would remove of a kind of records (FR-2 of Deletion and block rules):
// their number, and their period, the first start and the last end, in UTC with millisecond
// precision. The period is zero when Count is 0.
type Extent struct {
	Count int64
	Start time.Time
	End   time.Time
}

// Widen returns the extent of the records of e and of other, which have none in common.
func (e Extent) Widen(other Extent) Extent {
	switch {
	case other.Count == 0:
		return e
	case e.Count == 0:
		return other
	}

	widened := Extent{Count: e.Count + other.Count, Start: e.Start, End: e.End}

	if other.Start.Before(widened.Start) {
		widened.Start = other.Start
	}

	if other.End.After(widened.End) {
		widened.End = other.End
	}

	return widened
}

// SampleRowBytes is the average storage of a sample, its row and its index entries together. It was
// measured once with the dbstat table of SQLite: 178.3 bytes, over the 141,928 samples that the
// native pipeline stores from the records of a synthetic export (internal/synthexport) of seed 1,
// 60 days and a density of 12. The export of the fixture, 1,523 samples, gives 193.6 bytes, mostly
// the overhead of half-empty pages.
const SampleRowBytes = 178

// EstimatedStorage returns the estimated storage in bytes of a user with samples samples and
// routeBytes bytes of encoded routes. SQLite cannot measure the storage of one user: samples are
// counted at SampleRowBytes, and routes, the only rows of variable size that matter, at their size
// (FR-9 of Accounts and administration).
func EstimatedStorage(samples, routeBytes int64) int64 {
	return samples*SampleRowBytes + routeBytes
}

// SamplesRepository stores the samples of each user, their data availability and the sample count of
// each source, which SourcesRepository.SampleCounts reads. Each write that adds or removes samples
// updates both in its transaction. A sample of another user is never returned.
type SamplesRepository interface {
	// Upsert stores samples for userID in one transaction, in order, and counts them. A sample
	// whose natural key userID has not stored yet is inserted, and otherwise handled by its
	// OnConflict rule: a sample earlier in samples counts as stored.
	//
	// It returns ErrInvalid, and writes nothing of samples, when a sample has an empty natural key,
	// an unknown rule or origin, an end before its start, metadata that is not a JSON object, a type
	// that does not exist, or a source that userID does not have.
	Upsert(ctx context.Context, userID int64, samples []NewSample) (UpsertResult, error)
	// Stats returns the data availability of userID for each type they have samples of, sorted by
	// type id, or an empty list.
	Stats(ctx context.Context, userID int64) ([]SampleStats, error)
	// CountByUsers returns the number of samples of each user of userIDs, from their data
	// availability, every type together. The users without samples are left out. It reads no sample,
	// so that an admin sees how much data a user has, never their health (FR-9 and FR-10 of Accounts
	// and administration).
	CountByUsers(ctx context.Context, userIDs []int64) (map[int64]int64, error)
	// List returns the samples of userID that query asks for. It returns ErrInvalid when the limit
	// is below 1 or To is not after From.
	List(ctx context.Context, userID int64, query SamplesQuery) ([]Sample, error)
	// Count returns the number of samples of userID and of the type of typeID that start in
	// [from, to), those that List lists for the range. It returns ErrInvalid when to is not after
	// from.
	Count(ctx context.Context, userID, typeID int64, from, to time.Time) (int64, error)
	// ListOverlapping returns the samples of userID and of the type of typeID that start in [from, to)
	// or overlap it, sorted by start then id, as the aggregates of the range need them. A sample
	// overlaps [from, to) when it starts before to and ends after from. It returns ErrInvalid when to
	// is not after from.
	ListOverlapping(ctx context.Context, userID, typeID int64, from, to time.Time) ([]Sample, error)
	// DeleteByKey removes the sample of userID whose natural key is key, such as the key of a uuid
	// deleted at its source (FR-8 of Ingestion pipeline), and returns it, or ErrNotFound. The same
	// transaction updates the data availability of its type and the sample count of its source.
	DeleteByKey(ctx context.Context, userID int64, key []byte) (Sample, error)
	// DeleteByUser removes at most limit rows of the samples, data availability and source sample
	// counts of userID, in that order, and returns how many it removed. The data availability and
	// the counts are removed once no sample is left, so they may count samples already removed
	// meanwhile. It returns ErrInvalid when limit is below 1.
	DeleteByUser(ctx context.Context, userID int64, limit int) (int64, error)
	// DeleteByScope removes at most limit samples of userID that scope matches, and returns them
	// sorted by id, or an empty list once none is left. The same transaction updates the data
	// availability of their types and the sample counts of their sources. A source or type that
	// userID does not have matches nothing. It returns ErrInvalid when limit is below 1 or scope is
	// not Valid.
	//
	// A scope with a source removes only the samples after the cursor after, by type then id, and
	// returns the cursor of the last sample that it removed in that order, or after when it removes
	// none. A scope without source reads only the samples that it removes: it ignores after, and
	// returns the zero cursor.
	DeleteByScope(ctx context.Context, userID int64, scope Scope, after ScopeCursor, limit int) ([]Sample, ScopeCursor, error)
	// DeleteByIDs removes the samples of userID whose id is among ids, an id listed twice once, and
	// returns them sorted by id. An id of no sample of userID is skipped. The same transaction
	// updates the data availability of their types and the sample counts of their sources.
	DeleteByIDs(ctx context.Context, userID int64, ids []int64) ([]Sample, error)
	// ExtentOfIDs returns the extent of the samples of userID whose id is among ids, each counted
	// once, an id of no sample of userID skipped.
	ExtentOfIDs(ctx context.Context, userID int64, ids []int64) (Extent, error)
	// ExtentOfScope returns the extent of the samples of userID that scope matches, those that
	// DeleteByScope removes. It returns ErrInvalid when scope is not Valid.
	ExtentOfScope(ctx context.Context, userID int64, scope Scope) (Extent, error)
	// SourcesOfType returns the ids of the sources of userID that have samples of the type of typeID,
	// sorted, or an empty list.
	SourcesOfType(ctx context.Context, userID, typeID int64) ([]int64, error)
	// TypesOfSource returns the ids of the types that the source of userID whose id is sourceID has
	// samples of, sorted, or an empty list, also for a source that userID does not have.
	TypesOfSource(ctx context.Context, userID, sourceID int64) ([]int64, error)
	// ListOfSource returns at most limit samples of the source of userID whose id is sourceID,
	// sorted by type then id, as a merge moves them. It returns ErrInvalid when limit is below 1.
	ListOfSource(ctx context.Context, userID, sourceID int64, limit int) ([]Sample, error)
	// MoveSource moves each sample of moves, of the source of fromID of userID, to the source of
	// toID with its natural key, in order (FR-3 of Deduplication and source priority). A sample whose
	// new key userID has stored, a sample moved earlier in moves included, is removed instead, and
	// returned as it was. The same transaction updates the data availability of the types of the
	// removed samples and the sample counts of both sources.
	//
	// It returns ErrInvalid when userID has no source of toID or a key is empty, and ErrNotFound when
	// a sample of moves is not one of the source of fromID of userID, and writes nothing then.
	MoveSource(ctx context.Context, userID, fromID, toID int64, moves []Move) ([]Sample, error)
}
