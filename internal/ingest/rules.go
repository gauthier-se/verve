package ingest

import (
	"context"
	"slices"
	"time"

	"github.com/gauthier-se/verve/internal/store"
)

// blockCandidate is a record that a block rule may drop, once its type, source and natural key are
// known.
type blockCandidate struct {
	// typeID is the metric type of a sample, 0 for a workout.
	typeID     int64
	sourceID   int64
	start      time.Time
	naturalKey []byte
}

// BlockRules reads the block rules that the batches apply, and counts the records that they drop
// (FR-2 stage 5 of Ingestion pipeline).
type BlockRules interface {
	// Read returns the rules of userID that a batch of records of the natural keys keys applies,
	// reading through tx, the transaction of the batch: every rule of the source, type and source
	// and type levels, and the record rules whose key is among keys (FR-6 of Deletion and block
	// rules).
	Read(ctx context.Context, tx store.Repositories, userID int64, keys [][]byte) ([]store.BlockRule, error)
	// AddBlocked adds counts, the records that each rule of userID dropped by rule id, to the blocked
	// counts of the rules, through tx (FR-8 of Deletion and block rules).
	AddBlocked(ctx context.Context, tx store.Repositories, userID int64, counts map[int64]int64) error
}

// StoreBlockRules reads the block rules of the store, in the transaction of each batch, without a
// cache across batches, so that a rule created during an import, in this process or another one,
// applies from its next batch. It is the block rule set of a pipeline whose config sets none.
type StoreBlockRules struct{}

// Read reads the rules through tx.
func (StoreBlockRules) Read(ctx context.Context, tx store.Repositories, userID int64, keys [][]byte) ([]store.BlockRule, error) {
	return tx.BlockRules().ListForBatch(ctx, userID, keys)
}

// AddBlocked adds counts through tx.
func (StoreBlockRules) AddBlocked(ctx context.Context, tx store.Repositories, userID int64, counts map[int64]int64) error {
	return tx.BlockRules().AddBlocked(ctx, userID, counts)
}

// blockSet holds the rules of a batch, its record rules by natural key.
type blockSet struct {
	records map[string][]int64
	scope   []store.BlockRule
}

// newBlockSet returns the set of rules.
func newBlockSet(rules []store.BlockRule) blockSet {
	set := blockSet{records: make(map[string][]int64)}

	for _, rule := range rules {
		if rule.Level == store.BlockRecord {
			key := string(rule.Record.NaturalKey)
			set.records[key] = append(set.records[key], rule.ID)

			continue
		}

		set.scope = append(set.scope, rule)
	}

	return set
}

// match returns the ids of the rules of s that block c, none when no rule does (FR-4 of Deletion
// and block rules).
func (s blockSet) match(c blockCandidate) []int64 {
	ids := slices.Clone(s.records[string(c.naturalKey)])

	for _, rule := range s.scope {
		if scopeMatches(rule, c) {
			ids = append(ids, rule.ID)
		}
	}

	return ids
}

// scopeMatches reports whether rule, a rule of the source, type or source and type level, blocks c:
// of the source that the rule targets, when it targets one, of its type, when it targets one, which a
// workout never is, and starting in its time range.
func scopeMatches(rule store.BlockRule, c blockCandidate) bool {
	switch {
	case rule.SourceID != 0 && rule.SourceID != c.sourceID:
		return false
	case rule.TypeID != 0 && rule.TypeID != c.typeID:
		return false
	case !rule.From.IsZero() && c.start.Before(rule.From):
		return false
	case !rule.To.IsZero() && !c.start.Before(rule.To):
		return false
	default:
		return true
	}
}

// DirtyRange is a time range of a type whose aggregates a batch changed.
type DirtyRange struct {
	TypeID int64
	// From is the start of the first sample of the range, and To the end of the last one.
	From, To time.Time
}

// DirtyRanges records the ranges that a batch changed, so that their aggregates are recomputed
// once it is committed (FR-2 stage 8 of Ingestion pipeline).
type DirtyRanges interface {
	// Record records ranges of userID in tx, the transaction of their batch.
	Record(ctx context.Context, tx store.Repositories, userID int64, ranges []DirtyRange) error
}

// NoDirtyRanges records nothing, for a pipeline whose aggregates nobody reads, such as in tests.
// The server records with aggregate.Recorder.
type NoDirtyRanges struct{}

// Record does nothing.
func (NoDirtyRanges) Record(context.Context, store.Repositories, int64, []DirtyRange) error {
	return nil
}

// WorkoutChange is a workout that a batch stored, updated or removed.
type WorkoutChange struct {
	ID int64
	// Start and End are the times of the workout as stored, or as it was for a removed one.
	Start, End time.Time
}

// WorkoutDuplicates flags the duplicate workouts (FR-11 of Deduplication and source priority).
type WorkoutDuplicates interface {
	// Evaluate evaluates again, through tx, the transaction of their batch, the duplicate groups
	// that changes, the workouts of userID that the batch stored, updated or removed, overlap.
	Evaluate(ctx context.Context, tx store.Repositories, userID int64, changes []WorkoutChange) error
}

// NoWorkoutDuplicates flags nothing, for a pipeline whose workouts lists nobody reads, such as in
// tests. The server flags with workouts.Detector.
type NoWorkoutDuplicates struct{}

// Evaluate does nothing.
func (NoWorkoutDuplicates) Evaluate(context.Context, store.Repositories, int64, []WorkoutChange) error {
	return nil
}
