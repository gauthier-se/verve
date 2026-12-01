package deletion_test

import (
	"cmp"
	"context"
	"fmt"
	"log/slog"
	"path/filepath"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/aggregate"
	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/deletion"
	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/jobs"
	"github.com/gauthier-se/verve/internal/store"
	"github.com/gauthier-se/verve/internal/store/sqlite"
	"github.com/gauthier-se/verve/internal/workouts"
)

// day0 is the first day of the records of the tests, at 8:00 UTC.
var day0 = time.Date(2026, 11, 2, 8, 0, 0, 0, time.UTC)

// day returns the time of day0, n days later.
func day(n int) time.Time {
	return day0.AddDate(0, 0, n)
}

// deletionEnv holds a store on a migrated database with two users: the user, with a watch and a
// nutrition app, and another user with an app of their own.
type deletionEnv struct {
	store      store.Store
	clock      *clock.Fake
	activities *catalog.Activities
	user       store.User
	other      store.User
	watch      store.Source
	app        store.Source
	otherApp   store.Source
	weight     store.MetricType
	steps      store.MetricType
}

func newDeletionEnv(t *testing.T) *deletionEnv {
	t.Helper()

	ctx := t.Context()

	db, err := sqlite.Open(ctx, filepath.Join(t.TempDir(), "verve.db"))
	require.NoError(t, err)

	_, err = sqlite.Migrate(ctx, db, sqlite.MigrateOptions{})
	require.NoError(t, err)

	clk := clock.NewFake(day(10))
	st := sqlite.New(db, clk)
	t.Cleanup(func() { require.NoError(t, st.Close(context.Background())) })

	shipped, err := catalog.Shipped()
	require.NoError(t, err)
	require.NoError(t, st.MetricTypes().Sync(ctx, shipped))

	activities, err := catalog.ShippedActivities()
	require.NoError(t, err)

	env := &deletionEnv{store: st, clock: clk, activities: activities}

	env.user, err = st.Users().Create(ctx, store.NewUser{Username: "alice", Role: store.RoleMember})
	require.NoError(t, err)

	env.other, err = st.Users().Create(ctx, store.NewUser{Username: "bob", Role: store.RoleMember})
	require.NoError(t, err)

	env.watch = env.resolve(t, env.user, store.SourceInfo{Name: "Apple Watch de Alice", DeviceModel: "Watch"}, store.SourceWatch)
	env.app = env.resolve(t, env.user, store.SourceInfo{Name: "MyFitnessPal"}, store.SourceApp)
	env.otherApp = env.resolve(t, env.other, store.SourceInfo{Name: "MyFitnessPal"}, store.SourceApp)

	env.weight, err = st.MetricTypes().GetByKey(ctx, "body_mass")
	require.NoError(t, err)

	env.steps, err = st.MetricTypes().GetByKey(ctx, "step_count")
	require.NoError(t, err)

	return env
}

// resolve returns the source of info of user, resolving it as a record of it would.
func (e *deletionEnv) resolve(t *testing.T, user store.User, info store.SourceInfo, kind store.SourceKind) store.Source {
	t.Helper()

	source, err := e.store.Sources().Resolve(t.Context(), user.ID, info, kind, day0)
	require.NoError(t, err)

	return source
}

// sample returns a sample of typ from source keyed by key, starting at start and lasting a minute.
func (e *deletionEnv) sample(source store.Source, typ store.MetricType, key string, start time.Time) store.NewSample {
	return store.NewSample{
		Sample: store.Sample{
			TypeID:     typ.ID,
			SourceID:   source.ID,
			Start:      start,
			End:        start.Add(time.Minute),
			Value:      72.5,
			Origin:     store.OriginXML,
			ImportID:   1,
			NaturalKey: []byte(key),
		},
		OnConflict: store.ConflictIgnore,
	}
}

// mustUpsertSamples stores samples for user.
func (e *deletionEnv) mustUpsertSamples(t *testing.T, user store.User, samples ...store.NewSample) {
	t.Helper()

	_, err := e.store.Samples().Upsert(t.Context(), user.ID, samples)
	require.NoError(t, err)
}

// workout returns a 30 minute run from source keyed by key, starting at start.
func (e *deletionEnv) workout(source store.Source, key string, start time.Time) store.NewWorkout {
	return store.NewWorkout{
		Workout: store.Workout{
			SourceID:     source.ID,
			Origin:       store.OriginXML,
			Activity:     "running",
			Start:        start,
			End:          start.Add(30 * time.Minute),
			Duration:     1800,
			LocationType: store.LocationOutdoor,
			ImportID:     1,
			NaturalKey:   []byte(key),
		},
		OnConflict: store.ConflictIgnore,
	}
}

// mustUpsertWorkout stores workout for user, with a route when withRoute, and returns its id.
func (e *deletionEnv) mustUpsertWorkout(t *testing.T, user store.User, workout store.NewWorkout, withRoute bool) int64 {
	t.Helper()

	stored, err := e.store.Workouts().Upsert(t.Context(), user.ID, workout)
	require.NoError(t, err)

	if withRoute {
		require.NoError(t, e.store.Workouts().SetRoute(t.Context(), user.ID, stored.ID, route()))
	}

	return stored.ID
}

// route returns a route around Lyon.
func route() store.WorkoutRoute {
	return store.WorkoutRoute{
		Encoded:    []byte{0x01, 0x28, 0xb5, 0x2f, 0xfd, 0x00},
		Box:        store.RouteBox{MinLat: 45.74, MinLon: 4.82, MaxLat: 45.76, MaxLon: 4.85},
		Distance:   5000,
		PointCount: 1800,
		Polyline:   "_p~iF~ps|U_ulLnnqC",
	}
}

// deleter returns the deleter of the environment, which records dirty ranges and flags duplicate
// workouts as the server does.
func (e *deletionEnv) deleter() *deletion.Deleter {
	return deletion.NewDeleter(deletion.Config{
		Store:       e.store,
		DirtyRanges: aggregate.NewRecorder(nil),
		Duplicates:  workouts.NewDetector(e.activities),
	})
}

// runDeletion queues the data.delete job of scope for the user, runs the jobs with the in-process
// worker until none is left, and checks that the job completed.
func (e *deletionEnv) runDeletion(t *testing.T, scope store.Scope) {
	t.Helper()

	ctx := t.Context()

	var job store.Job

	require.NoError(t, e.store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		var err error

		job, err = deletion.Queue(ctx, tx, nil, e.user.ID, scope)

		return err
	}))

	e.runJobs(t)

	got, err := e.store.Jobs().Get(ctx, job.ID)
	require.NoError(t, err)
	require.Equal(t, store.JobCompleted, got.Status, got.LastError)
}

// runJobs runs the queued jobs of the deletions and of the aggregates with the in-process worker
// until none is left.
func (e *deletionEnv) runJobs(t *testing.T) {
	t.Helper()

	registry := jobs.NewRegistry()
	deletion.Register(registry, e.deleter())
	aggregate.Register(registry, e.store)

	worker := jobs.NewWorker(e.store, registry, e.clock, slog.New(slog.DiscardHandler), jobs.Options{})

	for {
		claimed, err := worker.Tick(t.Context())
		require.NoError(t, err)

		if !claimed {
			return
		}
	}
}

// sampleKeys returns the natural keys of the samples of user, every type together, sorted.
func (e *deletionEnv) sampleKeys(t *testing.T, user store.User) []string {
	t.Helper()

	keys := []string{}

	for _, typ := range []store.MetricType{e.weight, e.steps} {
		samples, err := e.store.Samples().List(t.Context(), user.ID, store.SamplesQuery{
			TypeID: typ.ID, From: day(-400), To: day(400), Limit: 5000,
		})
		require.NoError(t, err)

		for _, s := range samples {
			keys = append(keys, string(s.NaturalKey))
		}
	}

	slices.Sort(keys)

	return keys
}

// allWorkouts returns the workouts of user, duplicates included.
func (e *deletionEnv) allWorkouts(t *testing.T, user store.User) []store.Workout {
	t.Helper()

	list, err := e.store.Workouts().List(t.Context(), user.ID, store.WorkoutsQuery{
		From: day(-400), To: day(400), Limit: 5000, WithDuplicates: true,
	})
	require.NoError(t, err)

	return list
}

// workoutKeys returns the natural keys of the workouts of user, duplicates included, sorted.
func (e *deletionEnv) workoutKeys(t *testing.T, user store.User) []string {
	t.Helper()

	keys := []string{}
	for _, w := range e.allWorkouts(t, user) {
		keys = append(keys, string(w.NaturalKey))
	}

	slices.Sort(keys)

	return keys
}

// seed stores, for the user, weights of the app on day 1 and day 2, a weight of the watch, steps of
// the app, a run of the app with a route and a run of the watch, and, for the other user, a weight
// of their app.
func (e *deletionEnv) seed(t *testing.T) (appRun int64) {
	t.Helper()

	e.mustUpsertSamples(t, e.user,
		e.sample(e.app, e.weight, "weight app 1", day(1)),
		e.sample(e.app, e.weight, "weight app 2", day(2)),
		e.sample(e.watch, e.weight, "weight watch", day(1)),
		e.sample(e.app, e.steps, "steps app", day(1)),
	)
	e.mustUpsertSamples(t, e.other, e.sample(e.otherApp, e.weight, "weight app 1", day(1)))

	appRun = e.mustUpsertWorkout(t, e.user, e.workout(e.app, "run app", day(1)), true)
	e.mustUpsertWorkout(t, e.user, e.workout(e.watch, "run watch", day(3)), false)

	return appRun
}

// Given a job data.delete with a source and a type, when it runs, then it removes the samples of
// that type from that source, and keeps the other types of the source, the other sources of the
// type, the workouts, and the data of other users.
func TestDeletion_SourceAndTypeRemovesTheSamplesOfThatTypeFromThatSource(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	env.seed(t)

	env.runDeletion(t, store.Scope{SourceID: env.app.ID, TypeID: env.weight.ID})

	require.Equal(t, []string{"steps app", "weight watch"}, env.sampleKeys(t, env.user))
	require.Equal(t, []string{"run app", "run watch"}, env.workoutKeys(t, env.user))
	require.Equal(t, []string{"weight app 1"}, env.sampleKeys(t, env.other))
}

// Given a type scope, when the job runs, then the samples of that type from every source are
// removed, and no workout.
func TestDeletion_TypeRemovesTheSamplesOfEverySourceAndNoWorkout(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	env.seed(t)

	env.runDeletion(t, store.Scope{TypeID: env.weight.ID})

	require.Equal(t, []string{"steps app"}, env.sampleKeys(t, env.user))
	require.Equal(t, []string{"run app", "run watch"}, env.workoutKeys(t, env.user))
	require.Equal(t, []string{"weight app 1"}, env.sampleKeys(t, env.other))
}

// Given a source scope, when the job runs, then the samples of every type of the source and its
// workouts, with their routes, are removed.
func TestDeletion_SourceRemovesEveryTypeAndTheWorkoutsWithTheirRoutes(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	appRun := env.seed(t)

	env.runDeletion(t, store.Scope{SourceID: env.app.ID})

	require.Equal(t, []string{"weight watch"}, env.sampleKeys(t, env.user))
	require.Equal(t, []string{"run watch"}, env.workoutKeys(t, env.user))
	require.Equal(t, []string{"weight app 1"}, env.sampleKeys(t, env.other))

	_, err := env.store.Workouts().GetRoute(t.Context(), env.user.ID, appRun)
	require.ErrorIs(t, err, store.ErrNotFound)
}

// Given a time range, when the job runs, then a record that starts at from is removed, and one that
// starts at to stays, samples and workouts alike.
func TestDeletion_RangeRemovesARecordStartingAtFromAndKeepsOneStartingAtTo(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)

	env.mustUpsertSamples(t, env.user,
		env.sample(env.app, env.weight, "weight before", day(1).Add(-time.Millisecond)),
		env.sample(env.app, env.weight, "weight at from", day(1)),
		env.sample(env.app, env.steps, "steps inside", day(1).Add(12*time.Hour)),
		env.sample(env.app, env.weight, "weight at to", day(2)),
	)
	env.mustUpsertWorkout(t, env.user, env.workout(env.app, "run at from", day(1)), true)
	env.mustUpsertWorkout(t, env.user, env.workout(env.app, "run at to", day(2)), false)

	env.runDeletion(t, store.Scope{SourceID: env.app.ID, From: day(1), To: day(2)})

	require.Equal(t, []string{"weight at to", "weight before"}, env.sampleKeys(t, env.user))
	require.Equal(t, []string{"run at to"}, env.workoutKeys(t, env.user))
}

// Given a scope that matches nothing, or a source or type that no longer exists, when the job runs,
// then it completes and removes nothing.
func TestDeletion_ScopeThatMatchesNothingCompletesAndRemovesNothing(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	env.seed(t)

	// A source merged into the watch no longer exists once its merge ended.
	gone := env.resolve(t, env.user, store.SourceInfo{Name: "Old scale", DeviceModel: "Scale"}, store.SourceScale)
	require.NoError(t, env.store.Sources().StartMerge(t.Context(), env.user.ID, env.watch.ID, []int64{gone.ID}))
	require.NoError(t, env.store.Sources().FinishMerge(t.Context(), env.user.ID, gone.ID))

	for _, scope := range []store.Scope{
		{SourceID: env.app.ID, From: day(20)},
		{TypeID: env.weight.ID, To: day(0)},
		{SourceID: gone.ID},
		{SourceID: env.otherApp.ID},
		{TypeID: env.weight.ID + 100_000},
	} {
		env.runDeletion(t, scope)
	}

	require.Equal(t, []string{"steps app", "weight app 1", "weight app 2", "weight watch"}, env.sampleKeys(t, env.user))
	require.Equal(t, []string{"run app", "run watch"}, env.workoutKeys(t, env.user))
}

// Given removed samples, then sample_stats and source_stats follow, a type without samples left
// having no data availability, and their dirty ranges are recorded with an aggregate.recompute job,
// so that once it ran the series of the type no longer counts them.
func TestDeletion_RemovedSamplesLeaveTheStatsAndTheAggregates(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	ctx := t.Context()

	weighIn := func(source store.Source, key string, at time.Time, kg float64) store.NewSample {
		sample := env.sample(source, env.weight, key, at)
		sample.End, sample.Value = at, kg

		return sample
	}

	env.mustUpsertSamples(t, env.user,
		weighIn(env.app, "weight app 1", day(1), 80),
		weighIn(env.app, "weight app 2", day(2), 81),
		weighIn(env.watch, "weight watch", day(1).Add(time.Hour), 70),
		env.sample(env.app, env.steps, "steps app", day(1)),
	)

	require.NoError(t, env.store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		return aggregate.NewRecorder(nil).RecomputeTypes(ctx, tx, env.user.ID, env.weight.ID, env.steps.ID)
	}))
	env.runJobs(t)

	dailyWeights := func() map[time.Time]float64 {
		rows, err := env.store.Aggregates().ListDaily(ctx, env.user.ID, env.weight.ID, day(-10), day(10))
		require.NoError(t, err)

		got := map[time.Time]float64{}
		for _, row := range rows {
			got[row.Start] = row.Sum / float64(row.Count)
		}

		return got
	}

	midnight := func(n int) time.Time { return day(n).Truncate(24 * time.Hour) }

	require.Len(t, dailyWeights(), 2, "both days have weights before the deletion")

	env.runDeletion(t, store.Scope{SourceID: env.app.ID, TypeID: env.weight.ID})

	stats, err := env.store.Samples().Stats(ctx, env.user.ID)
	require.NoError(t, err)
	require.Equal(t, []store.SampleStats{
		{TypeID: env.steps.ID, FirstAt: day(1), LastAt: day(1), Count: 1},
		{TypeID: env.weight.ID, FirstAt: day(1).Add(time.Hour), LastAt: day(1).Add(time.Hour), Count: 1},
	}, sortedStats(stats))

	counts, err := env.store.Sources().SampleCounts(ctx, env.user.ID)
	require.NoError(t, err)
	require.Equal(t, map[int64]int64{env.app.ID: 1, env.watch.ID: 1}, counts)

	require.Equal(t, map[time.Time]float64{midnight(1): 70}, dailyWeights(), "the series no longer counts the app")

	env.runDeletion(t, store.Scope{TypeID: env.steps.ID})

	stats, err = env.store.Samples().Stats(ctx, env.user.ID)
	require.NoError(t, err)
	require.Equal(t, []store.SampleStats{
		{TypeID: env.weight.ID, FirstAt: day(1).Add(time.Hour), LastAt: day(1).Add(time.Hour), Count: 1},
	}, stats, "a type without samples left has no data availability")

	steps, err := env.store.Aggregates().ListDaily(ctx, env.user.ID, env.steps.ID, day(-10), day(10))
	require.NoError(t, err)
	require.Empty(t, steps)
}

// sortedStats returns stats sorted by type id.
func sortedStats(stats []store.SampleStats) []store.SampleStats {
	return slices.SortedFunc(slices.Values(stats), func(a, b store.SampleStats) int { return cmp.Compare(a.TypeID, b.TypeID) })
}

// Given a removed workout that was kept in a duplicate group, when the job runs, then the next one
// of the group becomes kept.
func TestDeletion_RemovedKeptWorkoutMakesTheNextOneKept(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	ctx := t.Context()

	watchRun := env.mustUpsertWorkout(t, env.user, env.workout(env.watch, "run watch", day(1)), false)
	appRun := env.mustUpsertWorkout(t, env.user, env.workout(env.app, "run app", day(1)), false)
	env.evaluateDuplicates(t, watchRun, appRun)

	got, err := env.store.Workouts().Get(ctx, env.user.ID, appRun)
	require.NoError(t, err)
	require.Equal(t, watchRun, got.DuplicateOf, "the run of the app duplicates the run of the watch")

	env.runDeletion(t, store.Scope{SourceID: env.watch.ID})

	got, err = env.store.Workouts().Get(ctx, env.user.ID, appRun)
	require.NoError(t, err)
	require.Zero(t, got.DuplicateOf, "the run of the app is kept")
}

// evaluateDuplicates evaluates the duplicate groups of the workouts of ids of the user, as the
// pipeline does once it stored them.
func (e *deletionEnv) evaluateDuplicates(t *testing.T, ids ...int64) {
	t.Helper()

	ctx := t.Context()

	var changes []ingest.WorkoutChange

	for _, id := range ids {
		w, err := e.store.Workouts().Get(ctx, e.user.ID, id)
		require.NoError(t, err)

		changes = append(changes, ingest.WorkoutChange{ID: id, Start: w.Start, End: w.End})
	}

	require.NoError(t, e.store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		return workouts.NewDetector(e.activities).Evaluate(ctx, tx, e.user.ID, changes)
	}))
}

// txCounts is what one transaction of a deletion removed.
type txCounts struct {
	samples, routes, workouts int
}

// countingStore records, for each committed transaction of the store it wraps, the samples, routes
// and workouts that its deletions by scope removed, and cancels stop once stopAfter transactions
// are committed, when stopAfter is above 0.
type countingStore struct {
	store.Store

	txs       *[]txCounts
	stopAfter int
	stop      context.CancelFunc
}

func (s countingStore) WithTx(ctx context.Context, fn func(ctx context.Context, tx store.Repositories) error) error {
	var counts txCounts

	err := s.Store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		return fn(ctx, countingRepos{Repositories: tx, counts: &counts})
	})
	if err != nil {
		return err
	}

	*s.txs = append(*s.txs, counts)

	if s.stopAfter > 0 && len(*s.txs) == s.stopAfter {
		s.stop()
	}

	return nil
}

type countingRepos struct {
	store.Repositories

	counts *txCounts
}

func (r countingRepos) Samples() store.SamplesRepository {
	return countingSamples{SamplesRepository: r.Repositories.Samples(), counts: r.counts}
}

func (r countingRepos) Workouts() store.WorkoutsRepository {
	return countingWorkouts{WorkoutsRepository: r.Repositories.Workouts(), counts: r.counts}
}

type countingSamples struct {
	store.SamplesRepository

	counts *txCounts
}

func (r countingSamples) DeleteByScope(ctx context.Context, userID int64, scope store.Scope, after store.ScopeCursor, limit int) ([]store.Sample, store.ScopeCursor, error) {
	removed, next, err := r.SamplesRepository.DeleteByScope(ctx, userID, scope, after, limit)
	r.counts.samples += len(removed)

	return removed, next, err
}

type countingWorkouts struct {
	store.WorkoutsRepository

	counts *txCounts
}

func (r countingWorkouts) DeleteByScope(ctx context.Context, userID int64, scope store.Scope, after store.ScopeCursor, limit int) ([]store.Workout, store.ScopeCursor, error) {
	removed, next, err := r.WorkoutsRepository.DeleteByScope(ctx, userID, scope, after, limit)
	r.counts.workouts += len(removed)

	return removed, next, err
}

func (r countingWorkouts) DeleteRoutesByScope(ctx context.Context, userID int64, scope store.Scope, after store.ScopeCursor, limit int) (int64, store.ScopeCursor, error) {
	removed, next, err := r.WorkoutsRepository.DeleteRoutesByScope(ctx, userID, scope, after, limit)
	r.counts.routes += int(removed)

	return removed, next, err
}

// seedLarge stores, for the user, 1,001 weights of the app and 1,001 runs of the app an hour apart,
// the first 101 with a route, a weight of the watch, and a manual run that duplicates the first run
// of the app, in one transaction, and computes the aggregates of the weights.
func (e *deletionEnv) seedLarge(t *testing.T) {
	t.Helper()

	ctx := t.Context()

	manual := e.resolve(t, e.user, store.SourceInfo{Name: "Health"}, store.SourceManual)

	var weights []store.NewSample
	for i := range 1001 {
		weights = append(weights, e.sample(e.app, e.weight, fmt.Sprintf("weight %d", i), day0.Add(time.Duration(i)*time.Hour)))
	}

	weights = append(weights, e.sample(e.watch, e.weight, "weight watch", day0))

	var ids []int64

	require.NoError(t, e.store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		if _, err := tx.Samples().Upsert(ctx, e.user.ID, weights); err != nil {
			return err
		}

		for i := range 1001 {
			stored, err := tx.Workouts().Upsert(ctx, e.user.ID, e.workout(e.app, fmt.Sprintf("run %d", i), day0.Add(time.Duration(i)*time.Hour)))
			if err != nil {
				return err
			}

			if i < 101 {
				if err := tx.Workouts().SetRoute(ctx, e.user.ID, stored.ID, route()); err != nil {
					return err
				}
			}

			ids = append(ids, stored.ID)
		}

		stored, err := tx.Workouts().Upsert(ctx, e.user.ID, e.workout(manual, "run manual", day0))
		ids = append(ids, stored.ID)

		return err
	}))

	e.evaluateDuplicates(t, ids[0], ids[len(ids)-1])

	require.NoError(t, e.store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		return aggregate.NewRecorder(nil).RecomputeTypes(ctx, tx, e.user.ID, e.weight.ID)
	}))
	e.runJobs(t)
}

// deletionResult is what a deletion leaves of the data of the user.
type deletionResult struct {
	samples  []string
	workouts map[string]bool
	stats    []store.SampleStats
	counts   map[int64]int64
	// weights holds the number of weights of each day of the daily aggregates, by start.
	weights map[time.Time]int64
}

// result runs the queued jobs, the recomputation of the aggregates among them, and returns what is
// left of the data of the user: the keys of their samples, whether each of their workouts is kept,
// their data availability, the sample counts of their sources and their daily weights.
func (e *deletionEnv) result(t *testing.T) deletionResult {
	t.Helper()

	ctx := t.Context()

	e.runJobs(t)

	stats, err := e.store.Samples().Stats(ctx, e.user.ID)
	require.NoError(t, err)

	counts, err := e.store.Sources().SampleCounts(ctx, e.user.ID)
	require.NoError(t, err)

	kept := map[string]bool{}
	for _, w := range e.allWorkouts(t, e.user) {
		kept[string(w.NaturalKey)] = w.DuplicateOf == 0
	}

	rows, err := e.store.Aggregates().ListDaily(ctx, e.user.ID, e.weight.ID, day(-10), day(100))
	require.NoError(t, err)

	weights := map[time.Time]int64{}
	for _, row := range rows {
		weights[row.Start] = row.Count
	}

	return deletionResult{samples: e.sampleKeys(t, e.user), workouts: kept, stats: stats, counts: counts, weights: weights}
}

// Given more records than a batch, when the job runs, then each transaction removes at most 1,000
// samples, 100 routes or 1,000 workouts, until none is left.
func TestDeletion_EachTransactionRemovesAtMostABatch(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	env.seedLarge(t)

	var txs []txCounts

	deleter := deletion.NewDeleter(deletion.Config{
		Store:       countingStore{Store: env.store, txs: &txs},
		DirtyRanges: aggregate.NewRecorder(nil),
		Duplicates:  workouts.NewDetector(env.activities),
	})

	require.NoError(t, deleter.Run(t.Context(), env.user.ID, store.Scope{SourceID: env.app.ID}))

	require.Equal(t, []txCounts{
		{samples: 1000}, {samples: 1},
		{routes: 100}, {routes: 1},
		{workouts: 1000}, {workouts: 1},
	}, txs)
	require.Equal(t, deletionResult{
		samples:  []string{"weight watch"},
		workouts: map[string]bool{"run manual": true},
		stats:    []store.SampleStats{{TypeID: env.weight.ID, FirstAt: day0, LastAt: day0, Count: 1}},
		counts:   map[int64]int64{env.watch.ID: 1},
		weights:  map[time.Time]int64{day0.Truncate(24 * time.Hour): 1},
	}, env.result(t))
}

// Given more records than a batch, when the job is stopped between batches, then it resumes on its
// next run and ends as an uninterrupted run would, its aggregates included: each batch records the
// ranges of what it removed. A scope with a time range, whose batches start after the last record
// that the previous one removed, past the records before the range, ends the same: a run starts
// again from the first record, even on the same deleter.
func TestDeletion_StoppedJobResumesAndEndsAsAnUninterruptedRun(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name        string
		scope       func(env *deletionEnv) store.Scope
		wantSamples []string
	}{
		{"Source", func(env *deletionEnv) store.Scope {
			return store.Scope{SourceID: env.app.ID}
		}, []string{"weight watch"}},
		{"SourceInARange", func(env *deletionEnv) store.Scope {
			return store.Scope{SourceID: env.app.ID, From: day0.Add(time.Hour)}
		}, []string{"weight 0", "weight watch"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			uninterrupted := newDeletionEnv(t)
			uninterrupted.seedLarge(t)
			require.NoError(t, uninterrupted.deleter().Run(t.Context(), uninterrupted.user.ID, tc.scope(uninterrupted)))

			want := uninterrupted.result(t)
			require.Equal(t, tc.wantSamples, want.samples)

			// The uninterrupted run commits six transactions: the job stops after each of the first
			// five.
			for stopAfter := 1; stopAfter <= 5; stopAfter++ {
				t.Run(fmt.Sprintf("StoppedAfter%dBatches", stopAfter), func(t *testing.T) {
					t.Parallel()

					env := newDeletionEnv(t)
					env.seedLarge(t)

					ctx, stop := context.WithCancel(t.Context())
					defer stop()

					var txs []txCounts

					stopped := deletion.NewDeleter(deletion.Config{
						Store:       countingStore{Store: env.store, txs: &txs, stopAfter: stopAfter, stop: stop},
						DirtyRanges: aggregate.NewRecorder(nil),
						Duplicates:  workouts.NewDetector(env.activities),
					})

					err := stopped.Run(ctx, env.user.ID, tc.scope(env))
					require.ErrorIs(t, err, context.Canceled)
					require.Len(t, txs, stopAfter, "the job stops at the next batch boundary")

					require.NoError(t, stopped.Run(t.Context(), env.user.ID, tc.scope(env)))
					require.Equal(t, want, env.result(t))
				})
			}
		})
	}
}

// Given a scope, when Queue queues its job, then the job has the user as its user and the serial key
// of the imports of the user, and its payload holds the source, the type and the bounds of the scope
// as RFC 3339 instants in UTC, a member left out when the scope has none. A scope without source and
// type is refused.
func TestQueue_WritesThePayloadOfTheScope(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	paris := time.FixedZone("CET", 3600)

	for _, tc := range []struct {
		name  string
		scope store.Scope
		want  string
	}{
		{"Full", store.Scope{SourceID: 3, TypeID: 12, From: time.Date(2019, 1, 1, 1, 0, 0, 0, paris), To: time.Date(2022, 1, 1, 0, 0, 0, 0, time.UTC)},
			`{"sourceId":3,"typeId":12,"from":"2019-01-01T00:00:00Z","to":"2022-01-01T00:00:00Z"}`},
		{"TypeOnly", store.Scope{TypeID: 12}, `{"typeId":12}`},
		{"SourceFrom", store.Scope{SourceID: 3, From: time.Date(2019, 1, 1, 0, 0, 0, 0, time.UTC)}, `{"sourceId":3,"from":"2019-01-01T00:00:00Z"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var job store.Job

			require.NoError(t, env.store.WithTx(t.Context(), func(ctx context.Context, tx store.Repositories) error {
				var err error

				job, err = deletion.Queue(ctx, tx, nil, env.user.ID, tc.scope)

				return err
			}))

			require.Equal(t, deletion.KindDelete, job.Kind)
			require.Equal(t, env.user.ID, job.UserID)
			require.Equal(t, "import:"+strconv.FormatInt(env.user.ID, 10), job.SerialKey)
			require.JSONEq(t, tc.want, string(job.Payload))
		})
	}

	err := env.store.WithTx(t.Context(), func(ctx context.Context, tx store.Repositories) error {
		_, err := deletion.Queue(ctx, tx, nil, env.user.ID, store.Scope{From: day(0), To: day(1)})

		return err
	})
	require.ErrorIs(t, err, store.ErrInvalid)
}
