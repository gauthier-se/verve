package deletion_test

import (
	"context"
	"log/slog"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/aggregate"
	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/deletion"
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

	registry := jobs.NewRegistry()
	deletion.Register(registry, e.deleter())
	aggregate.Register(registry, e.store)

	worker := jobs.NewWorker(e.store, registry, e.clock, slog.New(slog.DiscardHandler), jobs.Options{})

	for {
		claimed, err := worker.Tick(ctx)
		require.NoError(t, err)

		if !claimed {
			break
		}
	}

	got, err := e.store.Jobs().Get(ctx, job.ID)
	require.NoError(t, err)
	require.Equal(t, store.JobCompleted, got.Status, got.LastError)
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
