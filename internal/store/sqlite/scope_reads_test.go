package sqlite

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"modernc.org/sqlite"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/deletion"
	"github.com/gauthier-se/verve/internal/store"
)

// scopeRangeFrom is the start of the range of the scopes of the tests of the reads of a deletion.
var scopeRangeFrom = time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC)

// The records of the source of the tests of the reads of a deletion: the records in the range fill
// several batches of each kind, and the samples and workouts before it come first in the order of the
// indexes, as when years of records were imported in order.
const (
	samplesInRange  = 4000
	workoutsInRange = 2500
	routesInRange   = 250
	recordsBefore   = 3000
	// extraPagesBound is the most pages that a batch after the first may read more than the same
	// batch without records before the range: a constant, far below recordsBefore, which a batch
	// that reads the records before the range again exceeds.
	extraPagesBound = 100
)

// pagePadding is the metadata of each record before the range: large enough that each such record
// fills a page of its own, so that the pages that a batch reads count the records before the range
// that it reads. Records in a page share one read, which would hide them behind the writes of the
// batch.
var pagePadding = json.RawMessage(`{"padding":"` + strings.Repeat("x", 3500) + `"}`)

// scopeBatch is a transaction of a deletion of a scope: the kind of records it removed, how many,
// and the pages that the writer read meanwhile, from its page cache or from the file.
type scopeBatch struct {
	kind    string
	removed int
	pages   int
}

// writerPages returns the pages that the writer connection of db read since the previous call, and
// starts counting again.
func writerPages(ctx context.Context, db *DB) (pages int, err error) {
	conn, err := db.Write().Conn(ctx)
	if err != nil {
		return 0, fmt.Errorf("take the writer: %w", err)
	}

	defer func() { err = errors.Join(err, conn.Close()) }()

	err = conn.Raw(func(driverConn any) error {
		status, ok := driverConn.(sqlite.DBStatus)
		if !ok {
			return errors.New("the writer has no page counters")
		}

		hits, _, err := status.Status(sqlite.DBStatusCacheHit, true)
		if err != nil {
			return err
		}

		misses, _, err := status.Status(sqlite.DBStatusCacheMiss, true)
		if err != nil {
			return err
		}

		pages = hits + misses

		return nil
	})

	return pages, err
}

// pageCountingStore records each transaction of the store as a scopeBatch.
type pageCountingStore struct {
	store.Store

	db      *DB
	batches *[]scopeBatch
}

func (s pageCountingStore) WithTx(ctx context.Context, fn func(ctx context.Context, tx store.Repositories) error) error {
	if _, err := writerPages(ctx, s.db); err != nil {
		return err
	}

	var batch scopeBatch

	err := s.Store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		return fn(ctx, batchRepositories{Repositories: tx, batch: &batch})
	})
	if err != nil {
		return err
	}

	if batch.pages, err = writerPages(ctx, s.db); err != nil {
		return err
	}

	*s.batches = append(*s.batches, batch)

	return nil
}

type batchRepositories struct {
	store.Repositories

	batch *scopeBatch
}

func (r batchRepositories) Samples() store.SamplesRepository {
	return batchSamples{SamplesRepository: r.Repositories.Samples(), batch: r.batch}
}

func (r batchRepositories) Workouts() store.WorkoutsRepository {
	return batchWorkouts{WorkoutsRepository: r.Repositories.Workouts(), batch: r.batch}
}

type batchSamples struct {
	store.SamplesRepository

	batch *scopeBatch
}

func (r batchSamples) DeleteByScope(ctx context.Context, userID int64, scope store.Scope, after store.ScopeCursor, limit int) ([]store.Sample, store.ScopeCursor, error) {
	removed, next, err := r.SamplesRepository.DeleteByScope(ctx, userID, scope, after, limit)
	r.batch.kind, r.batch.removed = "samples", len(removed)

	return removed, next, err
}

type batchWorkouts struct {
	store.WorkoutsRepository

	batch *scopeBatch
}

func (r batchWorkouts) DeleteByScope(ctx context.Context, userID int64, scope store.Scope, after store.ScopeCursor, limit int) ([]store.Workout, store.ScopeCursor, error) {
	removed, next, err := r.WorkoutsRepository.DeleteByScope(ctx, userID, scope, after, limit)
	r.batch.kind, r.batch.removed = "workouts", len(removed)

	return removed, next, err
}

func (r batchWorkouts) DeleteRoutesByScope(ctx context.Context, userID int64, scope store.Scope, after store.ScopeCursor, limit int) (int64, store.ScopeCursor, error) {
	removed, next, err := r.WorkoutsRepository.DeleteRoutesByScope(ctx, userID, scope, after, limit)
	r.batch.kind, r.batch.removed = "routes", int(removed)

	return removed, next, err
}

// seedRangedSource stores, for user, heart rates and, with workouts, runs before the range of the
// scopes, each with pagePadding, of the watch when beforeOfWatch and of a phone otherwise, then heart
// rates of the watch a minute apart in the range, and, with workouts, runs of the watch a minute
// apart in the range, the first with a route. The records before the range come first in the order
// of the indexes of the watch when they are of the watch, and are out of its way otherwise, in a
// database of the same size.
func seedRangedSource(ctx context.Context, t *testing.T, s store.Store, user store.User, withWorkouts, beforeOfWatch bool) {
	t.Helper()

	watch := seedSource(ctx, t, s, user)
	heart := seedHeartRate(ctx, t, s)
	beforeFrom := scopeRangeFrom.Add(-recordsBefore * time.Minute)

	beforeSource := watch
	if !beforeOfWatch {
		var err error

		beforeSource, err = s.Sources().Resolve(ctx, user.ID, store.SourceInfo{Name: "Phone", DeviceModel: "iPhone"},
			store.SourcePhone, deletionTestNow)
		require.NoError(t, err)
	}

	heartRates := func(source store.Source, prefix string, from time.Time, n int, metadata json.RawMessage) []store.NewSample {
		samples := make([]store.NewSample, 0, n)
		for i := range n {
			start := from.Add(time.Duration(i) * time.Minute)
			samples = append(samples, store.NewSample{
				Sample: store.Sample{
					TypeID: heart.ID, SourceID: source.ID, Start: start, End: start, Value: 60,
					Origin: store.OriginXML, NaturalKey: fmt.Appendf(nil, "%s %d", prefix, i), Metadata: metadata,
				},
				OnConflict: store.ConflictIgnore,
			})
		}

		return samples
	}

	runs := func(tx store.Repositories, source store.Source, prefix string, from time.Time, n, withRoute int, metadata json.RawMessage) error {
		for i := range n {
			start := from.Add(time.Duration(i) * time.Minute)

			run, err := tx.Workouts().Upsert(ctx, user.ID, store.NewWorkout{
				Workout: store.Workout{
					SourceID: source.ID, Origin: store.OriginXML, Activity: "running",
					Start: start, End: start.Add(time.Minute), Duration: 60, LocationType: store.LocationOutdoor,
					NaturalKey: fmt.Appendf(nil, "%s %d", prefix, i), Metadata: metadata,
				},
				OnConflict: store.ConflictIgnore,
			})
			if err != nil {
				return err
			}

			if i < withRoute {
				if err := tx.Workouts().SetRoute(ctx, user.ID, run.ID, store.WorkoutRoute{
					Encoded: []byte{0x01}, Box: store.RouteBox{MinLat: 45.74, MinLon: 4.82, MaxLat: 45.76, MaxLon: 4.85},
					Distance: 200, PointCount: 2, Polyline: "_p~iF~ps|U",
				}); err != nil {
					return err
				}
			}
		}

		return nil
	}

	require.NoError(t, s.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		samples := append(heartRates(beforeSource, "before", beforeFrom, recordsBefore, pagePadding),
			heartRates(watch, "in range", scopeRangeFrom, samplesInRange, nil)...)

		if _, err := tx.Samples().Upsert(ctx, user.ID, samples); err != nil {
			return err
		}

		if !withWorkouts {
			return nil
		}

		if err := runs(tx, beforeSource, "before", beforeFrom, recordsBefore, 0, pagePadding); err != nil {
			return err
		}

		return runs(tx, watch, "in range", scopeRangeFrom, workoutsInRange, routesInRange, nil)
	}))
}

// deleteRangedScope seeds the watch of a new store, with the records before the range of the watch
// when beforeOfWatch, runs the deletion of the scope of the watch that scope returns, and returns its
// batches.
func deleteRangedScope(t *testing.T, scope func(source store.Source, heart store.MetricType) store.Scope, withWorkouts, beforeOfWatch bool) []scopeBatch {
	t.Helper()

	ctx := t.Context()

	s, db := newTestStore(t, clock.NewFake(deletionTestNow))

	user, err := s.Users().Create(ctx, store.NewUser{Username: "alice", Role: store.RoleMember})
	require.NoError(t, err)

	seedRangedSource(ctx, t, s, user, withWorkouts, beforeOfWatch)

	var batches []scopeBatch

	deleter := deletion.NewDeleter(deletion.Config{Store: pageCountingStore{Store: s, db: db, batches: &batches}})
	require.NoError(t, deleter.Run(ctx, user.ID, scope(seedSource(ctx, t, s, user), seedHeartRate(ctx, t, s))))

	return batches
}

// Given a scope with a source and a time range over a source with many records before the range,
// first in the order of the indexes, when the job data.delete removes it, then each batch that
// removes a full batch after the first of its kind reads at most extraPagesBound pages more than the
// same batch over a database of the same size whose records before the range are of another source:
// it reads a bounded number of records out of the range, where it read every record before the range
// again. The first batch of each kind goes past the records before the
// range, once per run, which shows that the measure sees them.
func TestDeleteScope_BatchesOfARangedSourceReadABoundedNumberOfRecordsOutOfTheRange(t *testing.T) {
	t.Parallel()

	rangeTo := scopeRangeFrom.Add(samplesInRange * time.Minute)

	for _, tc := range []struct {
		name         string
		scope        func(source store.Source, heart store.MetricType) store.Scope
		withWorkouts bool
	}{
		{"SourceAndType", func(source store.Source, heart store.MetricType) store.Scope {
			return store.Scope{SourceID: source.ID, TypeID: heart.ID, From: scopeRangeFrom, To: rangeTo}
		}, false},
		{"Source", func(source store.Source, _ store.MetricType) store.Scope {
			return store.Scope{SourceID: source.ID, From: scopeRangeFrom, To: rangeTo}
		}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			baseline := deleteRangedScope(t, tc.scope, tc.withWorkouts, false)
			got := deleteRangedScope(t, tc.scope, tc.withWorkouts, true)

			require.Len(t, got, len(baseline))

			full := map[string]int{"samples": 1000, "routes": 100, "workouts": 1000}
			first := map[string]bool{}
			middle := 0

			for i, batch := range got {
				require.Equal(t, baseline[i].kind, batch.kind, "batch %d", i)
				require.Equal(t, baseline[i].removed, batch.removed, "batch %d", i)

				extra := batch.pages - baseline[i].pages

				if !first[batch.kind] {
					first[batch.kind] = true

					require.GreaterOrEqual(t, extra, recordsBefore/2,
						"the first batch of %s goes past the records before the range", batch.kind)

					continue
				}

				if batch.removed < full[batch.kind] {
					continue
				}

				middle++

				require.LessOrEqual(t, extra, extraPagesBound,
					"batch %d, of %d %s, read %d pages, against %d without records before the range",
					i, batch.removed, batch.kind, batch.pages, baseline[i].pages)
			}

			require.Positive(t, middle)
		})
	}
}
