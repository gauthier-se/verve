package deletion

import (
	"context"
	"errors"
	"fmt"

	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/store"
)

// MaxRecords is the most ids that a deletion of records takes, samples and workouts together, the
// largest page of the raw samples API (FR-1 of Deletion and block rules).
const MaxRecords = 5000

// Target is what a deletion removes (FR-1 of Deletion and block rules): the records of SampleIDs and
// WorkoutIDs, or the records of Scope, never both.
type Target struct {
	SampleIDs  []int64
	WorkoutIDs []int64
	// Scope is the scope of a deletion of a scope, zero for a deletion of records.
	Scope store.Scope
}

// IsScope reports whether t is a scope.
func (t Target) IsScope() bool {
	return t.Scope != store.Scope{}
}

// Valid reports whether t holds exactly one target: from 1 to MaxRecords ids, as listed, or a Valid
// scope.
func (t Target) Valid() bool {
	ids := len(t.SampleIDs) + len(t.WorkoutIDs)

	if t.IsScope() {
		return ids == 0 && t.Scope.Valid()
	}

	return ids >= 1 && ids <= MaxRecords
}

// Counts is what a deletion of records removed, or what the scope of a deletion matched when it was
// queued.
type Counts struct {
	Samples  int64
	Workouts int64
}

// Delete removes target of userID, in one transaction (FR-1 and FR-3 of Deletion and block rules).
//
// A deletion of records removes the samples and the workouts of userID among the ids, a workout with
// its route, skipping the ids of no record of userID, records the dirty ranges of the samples and
// evaluates again the duplicate groups of the workouts, and returns what it removed, each record
// once. With block, each removed record gets a record rule of origin deletion, its natural key and
// the fields of its key copied from the removed row.
//
// A deletion of a scope creates, with block, the rule of the level of the scope with its time range,
// and queues the job data.delete, which removes the records of the scope once it runs, and returns
// what the scope matched then. The remaining batches of an import that runs meanwhile read the rule.
//
// A rule equal to one that userID has is not created again. It returns store.ErrInvalid when target
// is not Valid, and the errors of CheckScope for its scope. Nothing changes then.
func (d *Deleter) Delete(ctx context.Context, userID int64, target Target, block bool) (Counts, error) {
	if !target.Valid() {
		return Counts{}, fmt.Errorf("delete data of user %d: %w", userID, store.ErrInvalid)
	}

	var counts Counts

	err := d.cfg.Store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		var err error

		if target.IsScope() {
			counts, err = d.deleteScope(ctx, tx, userID, target.Scope, block)
		} else {
			counts, err = d.deleteRecords(ctx, tx, userID, target, block)
		}

		return err
	})
	if err != nil {
		return Counts{}, fmt.Errorf("delete data of user %d: %w", userID, err)
	}

	return counts, nil
}

// deleteRecords removes the records of target through tx, with their rules when block.
func (d *Deleter) deleteRecords(ctx context.Context, tx store.Repositories, userID int64, target Target, block bool) (Counts, error) {
	samples, err := tx.Samples().DeleteByIDs(ctx, userID, target.SampleIDs)
	if err != nil {
		return Counts{}, fmt.Errorf("remove samples: %w", err)
	}

	workouts, err := tx.Workouts().DeleteByIDs(ctx, userID, target.WorkoutIDs)
	if err != nil {
		return Counts{}, fmt.Errorf("remove workouts: %w", err)
	}

	if err := d.recordDirty(ctx, tx, userID, samples); err != nil {
		return Counts{}, err
	}

	if err := d.evaluateDuplicates(ctx, tx, userID, workouts); err != nil {
		return Counts{}, err
	}

	if block {
		for _, s := range samples {
			record := ingest.BlockedSample(s)

			err := createRule(ctx, tx, store.BlockRule{
				UserID: userID, Level: store.BlockRecord, SourceID: s.SourceID, TypeID: s.TypeID,
				Origin: store.BlockDeletion, Record: &record,
			})
			if err != nil {
				return Counts{}, err
			}
		}

		for _, w := range workouts {
			record := ingest.BlockedWorkout(w)

			err := createRule(ctx, tx, store.BlockRule{
				UserID: userID, Level: store.BlockRecord, SourceID: w.SourceID, Origin: store.BlockDeletion, Record: &record,
			})
			if err != nil {
				return Counts{}, err
			}
		}
	}

	return Counts{Samples: int64(len(samples)), Workouts: int64(len(workouts))}, nil
}

// deleteScope creates the rule of scope through tx when block, and queues its job.
func (d *Deleter) deleteScope(ctx context.Context, tx store.Repositories, userID int64, scope store.Scope, block bool) (Counts, error) {
	if err := CheckScope(ctx, tx, userID, scope); err != nil {
		return Counts{}, err
	}

	counts, err := extentsOfScope(ctx, tx, userID, scope)
	if err != nil {
		return Counts{}, err
	}

	if block {
		if err := createRule(ctx, tx, ScopeRule(userID, scope, store.BlockDeletion)); err != nil {
			return Counts{}, err
		}
	}

	if _, err := Queue(ctx, tx, d.cfg.Queue, userID, scope); err != nil {
		return Counts{}, err
	}

	return Counts{Samples: counts.samples.Count, Workouts: counts.workouts.Count}, nil
}

// extents are the extents of what a deletion would remove, by kind.
type extents struct {
	samples, workouts store.Extent
}

// extentsOfScope returns the extents of the records of userID that scope matches, read through repos.
func extentsOfScope(ctx context.Context, repos store.Repositories, userID int64, scope store.Scope) (extents, error) {
	samples, err := repos.Samples().ExtentOfScope(ctx, userID, scope)
	if err != nil {
		return extents{}, fmt.Errorf("measure samples: %w", err)
	}

	workouts, err := repos.Workouts().ExtentOfScope(ctx, userID, scope)
	if err != nil {
		return extents{}, fmt.Errorf("measure workouts: %w", err)
	}

	return extents{samples: samples, workouts: workouts}, nil
}

// CheckScope checks the source of scope, read through repos, as a deletion of the scope or a rule
// of it needs it (Deletion and block rules, Data and API notes). It returns store.ErrNotFound when
// userID has no source of scope, and ingest.ErrMergeInProgress when a merge in progress holds it, as
// target or merged, since the merge would move its records before the job of the scope runs. A
// scope without source passes.
func CheckScope(ctx context.Context, repos store.Repositories, userID int64, scope store.Scope) error {
	if scope.SourceID == 0 {
		return nil
	}

	sources, err := repos.Sources().List(ctx, userID)
	if err != nil {
		return fmt.Errorf("list sources: %w", err)
	}

	found, merging := false, false

	for _, source := range sources {
		switch {
		case source.ID == scope.SourceID:
			found = true
			merging = merging || source.MergedInto != 0
		case source.MergedInto == scope.SourceID:
			merging = true
		}
	}

	switch {
	case !found:
		return fmt.Errorf("source %d: %w", scope.SourceID, store.ErrNotFound)
	case merging:
		return fmt.Errorf("source %d: %w", scope.SourceID, ingest.ErrMergeInProgress)
	default:
		return nil
	}
}

// ScopeRule returns the rule of userID that blocks what scope matches, of origin: of the source and
// type, source or type level, with the time range of scope (FR-4 of Deletion and block rules).
func ScopeRule(userID int64, scope store.Scope, origin store.BlockOrigin) store.BlockRule {
	level := store.BlockSourceAndType

	switch {
	case scope.TypeID == 0:
		level = store.BlockSource
	case scope.SourceID == 0:
		level = store.BlockType
	}

	return store.BlockRule{
		UserID:   userID,
		Level:    level,
		SourceID: scope.SourceID,
		TypeID:   scope.TypeID,
		From:     scope.From,
		To:       scope.To,
		Origin:   origin,
	}
}

// createRule creates rule through tx, unless its user has a rule equal to it (FR-3 of Deletion and
// block rules).
func createRule(ctx context.Context, tx store.Repositories, rule store.BlockRule) error {
	_, err := tx.BlockRules().FindEqual(ctx, rule)
	if err == nil {
		return nil
	}

	if !errors.Is(err, store.ErrNotFound) {
		return fmt.Errorf("find equal block rule: %w", err)
	}

	if _, err := tx.BlockRules().Create(ctx, rule); err != nil {
		return fmt.Errorf("create block rule: %w", err)
	}

	return nil
}
