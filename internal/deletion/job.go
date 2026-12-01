// Package deletion removes the data that a user asks to delete (Deletion and block rules): records
// in the request that asks for it, and the records of a scope as the job data.delete.
package deletion

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/jobs"
	"github.com/gauthier-se/verve/internal/store"
)

// KindDelete is the kind of the job that removes the records of a scope (FR-7 of Deletion and block
// rules).
const KindDelete = "data.delete"

// The most records of a kind that one transaction of the job removes, as account deletion does, so
// that the job never holds the writer for long: routes are the largest rows.
const (
	sampleBatchSize  = 1000
	routeBatchSize   = 100
	workoutBatchSize = 1000
)

// Payload is the payload of the job data.delete: the scope that it removes, a member left out when
// the scope has none (Deletion and block rules, Data and API notes).
type Payload struct {
	SourceID int64     `json:"sourceId,omitzero"`
	TypeID   int64     `json:"typeId,omitzero"`
	From     time.Time `json:"from,omitzero"`
	To       time.Time `json:"to,omitzero"`
}

// Scope returns the scope of p.
func (p Payload) Scope() store.Scope {
	return store.Scope{SourceID: p.SourceID, TypeID: p.TypeID, From: p.From, To: p.To}
}

// storeQueue writes jobs to the store without waking a worker, which finds them at its next poll.
type storeQueue struct{}

func (storeQueue) Enqueue(ctx context.Context, repos store.Repositories, job store.NewJob) (store.Job, error) {
	return repos.Jobs().Enqueue(ctx, job)
}

// Queue queues on queue, through tx, the transaction of the request that asks for it, the job that
// removes the records of scope of userID, and returns it. The job has the user as its user, so that
// account deletion cancels it with the other jobs of the user, and the serial key of the imports of
// the user, so that it runs after the import that runs or is queued before it, and removes what that
// import stored. A nil queue writes the job to the store without waking a worker. It returns
// store.ErrInvalid when scope is not valid.
func Queue(ctx context.Context, tx store.Repositories, queue ingest.JobQueue, userID int64, scope store.Scope) (store.Job, error) {
	if !scope.Valid() {
		return store.Job{}, fmt.Errorf("queue deletion of user %d: scope %+v: %w", userID, scope, store.ErrInvalid)
	}

	if queue == nil {
		queue = storeQueue{}
	}

	payload, err := json.Marshal(Payload{
		SourceID: scope.SourceID,
		TypeID:   scope.TypeID,
		From:     scope.From.UTC(),
		To:       scope.To.UTC(),
	})
	if err != nil {
		return store.Job{}, fmt.Errorf("queue deletion of user %d: %w", userID, err)
	}

	job, err := queue.Enqueue(ctx, tx, store.NewJob{
		Kind:      KindDelete,
		Payload:   payload,
		UserID:    userID,
		SerialKey: ingest.SerialKey(userID),
	})
	if err != nil {
		return store.Job{}, fmt.Errorf("queue deletion of user %d: %w", userID, err)
	}

	return job, nil
}

// Config configures a Deleter.
type Config struct {
	Store store.Store
	// Queue queues the jobs data.delete of the deletions of a scope, writing them to the store
	// without waking a worker when nil.
	Queue ingest.JobQueue
	// DirtyRanges records the ranges of the samples that each batch removes, ingest.NoDirtyRanges
	// when nil.
	DirtyRanges ingest.DirtyRanges
	// Duplicates evaluates again the duplicate groups of the workouts that each batch removes,
	// ingest.NoWorkoutDuplicates when nil.
	Duplicates ingest.WorkoutDuplicates
}

// Deleter runs the jobs data.delete. It is safe for concurrent use.
type Deleter struct {
	cfg Config
}

// NewDeleter returns a deleter of cfg.
func NewDeleter(cfg Config) *Deleter {
	if cfg.DirtyRanges == nil {
		cfg.DirtyRanges = ingest.NoDirtyRanges{}
	}

	if cfg.Duplicates == nil {
		cfg.Duplicates = ingest.NoWorkoutDuplicates{}
	}

	return &Deleter{cfg: cfg}
}

// Register adds the kind data.delete to registry, running on d, and returns it. A payload whose
// scope is not valid fails the job at once, since no retry fixes it.
func Register(registry *jobs.Registry, d *Deleter) jobs.Kind[Payload] {
	return jobs.Register(registry, KindDelete, jobs.KindOptions{}, func(ctx context.Context, job jobs.Job[Payload]) error {
		scope := job.Payload.Scope()
		if !scope.Valid() {
			return jobs.Permanent(fmt.Errorf("delete scope of user %d: %w", job.UserID, store.ErrInvalid))
		}

		return d.Run(ctx, job.UserID, scope)
	})
}

// Run removes the samples of userID that scope matches, then, for a scope with a source and no type,
// the routes of the matching workouts and those workouts, as account deletion does, in batches of
// at most 1,000 samples, 100 routes and 1,000 workouts, one transaction each. The transaction of
// each batch records the dirty ranges of the samples it removes, which queues their recomputation,
// and evaluates again the duplicate groups of the workouts it removes, as any removal does (FR-8 of
// Ingestion pipeline).
//
// Each batch of a kind starts after the last record that the previous one removed, so that a run
// reads the records of the source out of the range of the scope once, instead of at every batch. A
// batch only finds the records that remain, so that a run stopped at any point resumes from the
// start, finds what is left, and ends as an uninterrupted run would.
func (d *Deleter) Run(ctx context.Context, userID int64, scope store.Scope) error {
	if err := d.removeAll(ctx, userID, scope, d.removeSamples); err != nil {
		return err
	}

	if !scope.MatchesWorkouts() {
		return nil
	}

	if err := d.removeAll(ctx, userID, scope, d.removeRoutes); err != nil {
		return err
	}

	return d.removeAll(ctx, userID, scope, d.removeWorkouts)
}

// removeBatch removes through tx one batch of the records of a kind of scope after the cursor after,
// and returns the cursor of the next batch, and whether none is left.
type removeBatch func(ctx context.Context, tx store.Repositories, userID int64, scope store.Scope, after store.ScopeCursor) (store.ScopeCursor, bool, error)

// removeAll runs remove in a transaction each, each after the cursor that the previous one returned,
// until it reports that none is left. It returns the error of ctx once it is done, at the next batch
// boundary: the batches committed before stay.
func (d *Deleter) removeAll(ctx context.Context, userID int64, scope store.Scope, remove removeBatch) error {
	var after store.ScopeCursor

	for {
		if err := ctx.Err(); err != nil {
			return fmt.Errorf("stop deletion of scope of user %d: %w", userID, err)
		}

		var done bool

		err := d.cfg.Store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
			var err error

			after, done, err = remove(ctx, tx, userID, scope, after)

			return err
		})
		if err != nil {
			return fmt.Errorf("delete scope of user %d: %w", userID, err)
		}

		if done {
			return nil
		}
	}
}

// removeSamples removes a batch of samples, and records their ranges as dirty.
func (d *Deleter) removeSamples(ctx context.Context, tx store.Repositories, userID int64, scope store.Scope, after store.ScopeCursor) (store.ScopeCursor, bool, error) {
	removed, next, err := tx.Samples().DeleteByScope(ctx, userID, scope, after, sampleBatchSize)
	if err != nil {
		return after, false, fmt.Errorf("remove samples: %w", err)
	}

	if err := d.recordDirty(ctx, tx, userID, removed); err != nil {
		return after, false, err
	}

	return next, len(removed) < sampleBatchSize, nil
}

// recordDirty records through tx the ranges of removed, samples of userID, as dirty, which queues
// the recomputation of their aggregates.
func (d *Deleter) recordDirty(ctx context.Context, tx store.Repositories, userID int64, removed []store.Sample) error {
	if len(removed) == 0 {
		return nil
	}

	dirty := make([]ingest.DirtyRange, 0, len(removed))
	for _, s := range removed {
		dirty = append(dirty, ingest.DirtyRange{TypeID: s.TypeID, From: s.Start, To: s.End})
	}

	if err := d.cfg.DirtyRanges.Record(ctx, tx, userID, dirty); err != nil {
		return fmt.Errorf("record dirty ranges: %w", err)
	}

	return nil
}

// removeRoutes removes a batch of the routes of the workouts of scope.
func (d *Deleter) removeRoutes(ctx context.Context, tx store.Repositories, userID int64, scope store.Scope, after store.ScopeCursor) (store.ScopeCursor, bool, error) {
	removed, next, err := tx.Workouts().DeleteRoutesByScope(ctx, userID, scope, after, routeBatchSize)
	if err != nil {
		return after, false, fmt.Errorf("remove routes: %w", err)
	}

	return next, removed < routeBatchSize, nil
}

// removeWorkouts removes a batch of workouts, and evaluates again their duplicate groups, so that the
// next workout of the group of a removed kept workout becomes kept.
func (d *Deleter) removeWorkouts(ctx context.Context, tx store.Repositories, userID int64, scope store.Scope, after store.ScopeCursor) (store.ScopeCursor, bool, error) {
	removed, next, err := tx.Workouts().DeleteByScope(ctx, userID, scope, after, workoutBatchSize)
	if err != nil {
		return after, false, fmt.Errorf("remove workouts: %w", err)
	}

	if err := d.evaluateDuplicates(ctx, tx, userID, removed); err != nil {
		return after, false, err
	}

	return next, len(removed) < workoutBatchSize, nil
}

// evaluateDuplicates evaluates again through tx the duplicate groups of removed, workouts of userID,
// so that the next workout of the group of a removed kept workout becomes kept.
func (d *Deleter) evaluateDuplicates(ctx context.Context, tx store.Repositories, userID int64, removed []store.Workout) error {
	if len(removed) == 0 {
		return nil
	}

	changes := make([]ingest.WorkoutChange, 0, len(removed))
	for _, w := range removed {
		changes = append(changes, ingest.WorkoutChange{ID: w.ID, Start: w.Start, End: w.End})
	}

	if err := d.cfg.Duplicates.Evaluate(ctx, tx, userID, changes); err != nil {
		return fmt.Errorf("evaluate duplicate workouts: %w", err)
	}

	return nil
}
