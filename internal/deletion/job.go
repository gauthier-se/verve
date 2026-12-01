// Package deletion removes the data that a user asks to delete (Deletion and block rules): the
// records of a scope, as the job data.delete.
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
	SampleBatchSize  = 1000
	RouteBatchSize   = 100
	WorkoutBatchSize = 1000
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
// the routes of the matching workouts and those workouts, in batches of one transaction each.
func (d *Deleter) Run(ctx context.Context, userID int64, scope store.Scope) error {
	if err := d.removeAll(ctx, userID, scope, d.removeSamples); err != nil {
		return err
	}

	if scope.SourceID == 0 || scope.TypeID != 0 {
		return nil
	}

	if err := d.removeAll(ctx, userID, scope, d.removeRoutes); err != nil {
		return err
	}

	return d.removeAll(ctx, userID, scope, d.removeWorkouts)
}

// removeBatch removes one batch of the records of a kind of scope through tx, and reports whether
// none is left.
type removeBatch func(ctx context.Context, tx store.Repositories, userID int64, scope store.Scope) (bool, error)

// removeAll runs remove in a transaction each, until it reports that none is left.
func (d *Deleter) removeAll(ctx context.Context, userID int64, scope store.Scope, remove removeBatch) error {
	for {
		var done bool

		err := d.cfg.Store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
			var err error

			done, err = remove(ctx, tx, userID, scope)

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

// removeSamples removes a batch of samples.
func (d *Deleter) removeSamples(ctx context.Context, tx store.Repositories, userID int64, scope store.Scope) (bool, error) {
	removed, err := tx.Samples().DeleteByScope(ctx, userID, scope, SampleBatchSize)
	if err != nil {
		return false, fmt.Errorf("remove samples: %w", err)
	}

	return len(removed) < SampleBatchSize, nil
}

// removeRoutes removes a batch of the routes of the workouts of scope.
func (d *Deleter) removeRoutes(ctx context.Context, tx store.Repositories, userID int64, scope store.Scope) (bool, error) {
	removed, err := tx.Workouts().DeleteRoutesByScope(ctx, userID, scope, RouteBatchSize)
	if err != nil {
		return false, fmt.Errorf("remove routes: %w", err)
	}

	return removed < RouteBatchSize, nil
}

// removeWorkouts removes a batch of workouts.
func (d *Deleter) removeWorkouts(ctx context.Context, tx store.Repositories, userID int64, scope store.Scope) (bool, error) {
	removed, err := tx.Workouts().DeleteByScope(ctx, userID, scope, WorkoutBatchSize)
	if err != nil {
		return false, fmt.Errorf("remove workouts: %w", err)
	}

	return len(removed) < WorkoutBatchSize, nil
}
