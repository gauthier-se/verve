package deletion

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/gauthier-se/verve/internal/audit"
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

// Records returns the number of records that the ids of t name, an id listed twice counting once:
// a sample id and a workout id name different records.
func (t Target) Records() int {
	return distinct(t.SampleIDs) + distinct(t.WorkoutIDs)
}

// distinct returns the number of distinct ids of ids.
func distinct(ids []int64) int {
	return len(slices.Compact(slices.Sorted(slices.Values(ids))))
}

// Valid reports whether t holds exactly one target: ids of 1 to MaxRecords records, or a Valid
// scope.
func (t Target) Valid() bool {
	records := t.Records()

	if t.IsScope() {
		return records == 0 && t.Scope.Valid()
	}

	return records >= 1 && records <= MaxRecords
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
// A rule equal to one that userID has is not created again. The same transaction records
// data.deleted, with the client of ctx, and the rules that the deletion creates record no event of
// their own (FR-10). It returns store.ErrInvalid when target is not Valid, and the errors of
// CheckScope for its scope. Nothing changes then.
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

		if err != nil {
			return err
		}

		return recordDeleted(ctx, tx, userID, target, block, counts)
	})
	if err != nil {
		return Counts{}, fmt.Errorf("delete data of user %d: %w", userID, err)
	}

	return counts, nil
}

// recordDeleted records through tx the event data.deleted of the deletion of target by userID, with
// block, which counted counts. The event names the type of a scope by its key.
func recordDeleted(ctx context.Context, tx store.Repositories, userID int64, target Target, block bool, counts Counts) error {
	deleted := audit.DeletedData{Block: block, Samples: counts.Samples, Workouts: counts.Workouts}

	if target.IsScope() {
		scope := &audit.DeletedScope{SourceID: target.Scope.SourceID, From: target.Scope.From, To: target.Scope.To}

		if target.Scope.TypeID != 0 {
			metricType, err := tx.MetricTypes().Get(ctx, target.Scope.TypeID)
			if err != nil {
				return fmt.Errorf("get metric type: %w", err)
			}

			scope.Type = metricType.Key
		}

		deleted.Scope = scope
	}

	if err := audit.Record(ctx, tx.AuditEvents(), audit.DataDeleted(userID, deleted)); err != nil {
		return fmt.Errorf("record deletion: %w", err)
	}

	return nil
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

// Preview is what a deletion would remove now (FR-2 of Deletion and block rules): the counts, and
// the period of those records, Start the first start and End the last end, both zero when there is
// none.
type Preview struct {
	Counts

	Start time.Time
	End   time.Time
}

// Preview returns what the deletion of target of userID would remove now, the records of its ids or
// its scope, and changes nothing. It returns the errors of Delete for a target it refuses.
func (d *Deleter) Preview(ctx context.Context, userID int64, target Target) (Preview, error) {
	if !target.Valid() {
		return Preview{}, fmt.Errorf("preview deletion of user %d: %w", userID, store.ErrInvalid)
	}

	var (
		ext extents
		err error
	)

	if target.IsScope() {
		if err := CheckScope(ctx, d.cfg.Store, userID, target.Scope); err != nil {
			return Preview{}, fmt.Errorf("preview deletion of user %d: %w", userID, err)
		}

		ext, err = extentsOfScope(ctx, d.cfg.Store, userID, target.Scope)
	} else {
		ext, err = extentsOfIDs(ctx, d.cfg.Store, userID, target)
	}

	if err != nil {
		return Preview{}, fmt.Errorf("preview deletion of user %d: %w", userID, err)
	}

	period := ext.samples.Widen(ext.workouts)

	return Preview{
		Counts: Counts{Samples: ext.samples.Count, Workouts: ext.workouts.Count},
		Start:  period.Start,
		End:    period.End,
	}, nil
}

// extentsOfIDs returns the extents of the records of userID among the ids of target, read through
// repos.
func extentsOfIDs(ctx context.Context, repos store.Repositories, userID int64, target Target) (extents, error) {
	samples, err := repos.Samples().ExtentOfIDs(ctx, userID, target.SampleIDs)
	if err != nil {
		return extents{}, fmt.Errorf("measure samples: %w", err)
	}

	workouts, err := repos.Workouts().ExtentOfIDs(ctx, userID, target.WorkoutIDs)
	if err != nil {
		return extents{}, fmt.Errorf("measure workouts: %w", err)
	}

	return extents{samples: samples, workouts: workouts}, nil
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
