package storetest

import (
	"context"
	"errors"
	"math"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/store"
)

// lyonRoute returns a route around Lyon, its encoding a stand-in with a zero byte and bytes that
// are not UTF-8, so that the suite checks that it comes back byte for byte.
func lyonRoute() store.WorkoutRoute {
	return store.WorkoutRoute{
		Encoded:    []byte{0x01, 0x28, 0xb5, 0x2f, 0xfd, 0x00, 0xff, 0x80},
		Box:        store.RouteBox{MinLat: 45.7484721, MinLon: 4.8264531, MaxLat: 45.7674358, MaxLon: 4.8573159},
		Distance:   8012.25,
		PointCount: 2700,
		Polyline:   "_p~iF~ps|U_ulLnnqC_mqNvxq`@",
	}
}

// parisRoute returns another route, around Paris, every field different from those of lyonRoute.
func parisRoute() store.WorkoutRoute {
	return store.WorkoutRoute{
		Encoded:    []byte{0x01, 0x28, 0xb5, 0x2f, 0xfd, 0x42},
		Box:        store.RouteBox{MinLat: 48.8462218, MinLon: 2.3371129, MaxLat: 48.8583701, MaxLon: 2.3522219},
		Distance:   5003.5,
		PointCount: 1501,
		Polyline:   "o}iiHmsaM~@vA",
	}
}

func (st workoutsTest) mustSetRoute(ctx context.Context, t *testing.T, userID, workoutID int64, route store.WorkoutRoute) {
	t.Helper()

	require.NoError(t, st.store.Workouts().SetRoute(ctx, userID, workoutID, route))
}

func (st workoutsTest) mustGetRoute(ctx context.Context, t *testing.T, userID, workoutID int64) store.WorkoutRoute {
	t.Helper()

	got, err := st.store.Workouts().GetRoute(ctx, userID, workoutID)
	require.NoError(t, err)

	return got
}

func thumbnailOf(workoutID int64, route store.WorkoutRoute) store.RouteThumbnail {
	return store.RouteThumbnail{WorkoutID: workoutID, Box: route.Box, Polyline: route.Polyline}
}

// RunWorkoutRoutes runs the contract of the routes of WorkoutsRepository against the stores
// returned by newStore.
func RunWorkoutRoutes(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	runWorkoutRoutesSet(t, newStore)
	runWorkoutRoutesInvalid(t, newStore)
	runWorkoutRoutesGet(t, newStore)
	runWorkoutRoutesThumbnails(t, newStore)
	runWorkoutRoutesBytes(t, newStore)
	runWorkoutRoutesDelete(t, newStore)
	runWorkoutRoutesDeleteByScope(t, newStore)
}

// runWorkoutRoutesBytes runs the cases of RouteBytesByUsers.
func runWorkoutRoutesBytes(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given routes of two users, a replaced route and a workout without route, then
	// RouteBytesByUsers returns the size of the encoded routes of each user asked for, and leaves
	// out the users without routes.
	t.Run("RouteBytesByUsersSumsTheEncodedRoutesOfEachUser", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		first := st.mustUpsert(ctx, t, st.user.ID, st.run("a", workoutsTime))
		second := st.mustUpsert(ctx, t, st.user.ID, st.run("b", workoutsTime.Add(time.Hour)))
		st.mustUpsert(ctx, t, st.user.ID, st.run("c", workoutsTime.Add(2*time.Hour)))
		foreign := st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("a", workoutsTime))

		st.mustSetRoute(ctx, t, st.user.ID, first.ID, parisRoute())
		st.mustSetRoute(ctx, t, st.user.ID, first.ID, lyonRoute())
		st.mustSetRoute(ctx, t, st.user.ID, second.ID, parisRoute())
		st.mustSetRoute(ctx, t, st.other.ID, foreign.ID, parisRoute())

		// The encoding of lyonRoute has 8 bytes, that of parisRoute 6.
		got, err := st.store.Workouts().RouteBytesByUsers(ctx, []int64{st.user.ID, st.other.ID})
		require.NoError(t, err)
		require.Equal(t, map[int64]int64{st.user.ID: 14, st.other.ID: 6}, got)

		got, err = st.store.Workouts().RouteBytesByUsers(ctx, []int64{st.other.ID})
		require.NoError(t, err)
		require.Equal(t, map[int64]int64{st.other.ID: 6}, got)

		lonely := mustCreateUser(ctx, t, st.store.Users(), newUser("eden", "eden@example.com"))

		got, err = st.store.Workouts().RouteBytesByUsers(ctx, []int64{lonely.ID})
		require.NoError(t, err)
		require.Empty(t, got)

		got, err = st.store.Workouts().RouteBytesByUsers(ctx, nil)
		require.NoError(t, err)
		require.Empty(t, got)
	})
}

// runWorkoutRoutesSet runs the cases of the routes stored by SetRoute.
func runWorkoutRoutesSet(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given a workout, when SetRoute runs, then its encoded route, bounding box, distance, point
	// count and polyline are stored.
	t.Run("SetRouteStoresEveryFieldOfTheRoute", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		workout := st.mustUpsert(ctx, t, st.user.ID, st.run("a", workoutsTime))

		st.mustSetRoute(ctx, t, st.user.ID, workout.ID, lyonRoute())
		require.Equal(t, lyonRoute(), st.mustGetRoute(ctx, t, st.user.ID, workout.ID))
	})

	// Given a workout with a route, when SetRoute runs a second time, then the second route
	// replaces the first: a workout has at most one route.
	t.Run("SetRouteReplacesTheRouteOfTheWorkout", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		workout := st.mustUpsert(ctx, t, st.user.ID, st.run("a", workoutsTime))

		st.mustSetRoute(ctx, t, st.user.ID, workout.ID, lyonRoute())
		st.mustSetRoute(ctx, t, st.user.ID, workout.ID, parisRoute())
		require.Equal(t, parisRoute(), st.mustGetRoute(ctx, t, st.user.ID, workout.ID))

		thumbnails, err := st.store.Workouts().Thumbnails(ctx, st.user.ID, []int64{workout.ID})
		require.NoError(t, err)
		require.Equal(t, []store.RouteThumbnail{thumbnailOf(workout.ID, parisRoute())}, thumbnails)
	})

	// Given a workout updated by the rule update, then its route stays attached.
	t.Run("SetRouteKeepsTheRouteOfAnUpdatedWorkout", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		workout := st.fullRun("a")
		inserted := st.mustUpsert(ctx, t, st.user.ID, workout)
		st.mustSetRoute(ctx, t, st.user.ID, inserted.ID, lyonRoute())

		workout.Duration++
		updated := st.mustUpsert(ctx, t, st.user.ID, workout)
		require.Equal(t, store.OutcomeUpdated, updated.Outcome)
		require.Equal(t, lyonRoute(), st.mustGetRoute(ctx, t, st.user.ID, updated.ID))
	})

	// Given a workout of another user, or an unknown workout, when SetRoute runs, then it answers
	// ErrNotFound and stores nothing.
	t.Run("SetRouteAnswersNotFoundForAWorkoutOfAnotherUser", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		foreign := st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("a", workoutsTime))

		err := st.store.Workouts().SetRoute(ctx, st.user.ID, foreign.ID, lyonRoute())
		require.ErrorIs(t, err, store.ErrNotFound)

		err = st.store.Workouts().SetRoute(ctx, st.other.ID, foreign.ID+1, lyonRoute())
		require.ErrorIs(t, err, store.ErrNotFound)

		_, err = st.store.Workouts().GetRoute(ctx, st.other.ID, foreign.ID)
		require.ErrorIs(t, err, store.ErrNotFound, "the workout of the other user has no route")
	})
}

// runWorkoutRoutesInvalid runs the cases of the routes that SetRoute refuses.
func runWorkoutRoutesInvalid(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	invalid := []struct {
		name   string
		change func(route *store.WorkoutRoute)
	}{
		{"EmptyEncoding", func(route *store.WorkoutRoute) { route.Encoded = nil }},
		{"NoPoint", func(route *store.WorkoutRoute) { route.PointCount = 0 }},
		{"NegativeDistance", func(route *store.WorkoutRoute) { route.Distance = -1 }},
		{"NaNDistance", func(route *store.WorkoutRoute) { route.Distance = math.NaN() }},
		{"InfiniteDistance", func(route *store.WorkoutRoute) { route.Distance = math.Inf(1) }},
		{"MinLatAboveMaxLat", func(route *store.WorkoutRoute) { route.Box.MinLat = route.Box.MaxLat + 1e-7 }},
		{"MinLonAboveMaxLon", func(route *store.WorkoutRoute) { route.Box.MinLon = route.Box.MaxLon + 1e-7 }},
		{"NaNLatitude", func(route *store.WorkoutRoute) { route.Box.MaxLat = math.NaN() }},
		{"LatitudeOutOfRange", func(route *store.WorkoutRoute) { route.Box.MaxLat = 90.5 }},
		{"LongitudeOutOfRange", func(route *store.WorkoutRoute) { route.Box.MinLon = -180.5 }},
	}

	for _, tc := range invalid {
		// Given a route with a field that the store refuses, when SetRoute runs, then it answers
		// ErrInvalid and the stored route stays as it was.
		t.Run("SetRouteRefuses"+tc.name, func(t *testing.T) {
			t.Parallel()

			st := newWorkoutsTest(t, newStore)
			ctx := t.Context()

			workout := st.mustUpsert(ctx, t, st.user.ID, st.run("a", workoutsTime))
			st.mustSetRoute(ctx, t, st.user.ID, workout.ID, lyonRoute())

			route := parisRoute()
			tc.change(&route)

			err := st.store.Workouts().SetRoute(ctx, st.user.ID, workout.ID, route)
			require.ErrorIs(t, err, store.ErrInvalid)
			require.Equal(t, lyonRoute(), st.mustGetRoute(ctx, t, st.user.ID, workout.ID))
		})
	}
}

// runWorkoutRoutesGet runs the cases of GetRoute.
func runWorkoutRoutesGet(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given a workout without route, the workout with a route of another user, or an unknown
	// workout, then GetRoute answers ErrNotFound.
	t.Run("GetRouteAnswersNotFoundWithoutARouteOfTheUser", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		bare := st.mustUpsert(ctx, t, st.user.ID, st.run("a", workoutsTime))
		foreign := st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("a", workoutsTime))
		st.mustSetRoute(ctx, t, st.other.ID, foreign.ID, lyonRoute())

		for _, id := range []int64{bare.ID, foreign.ID, foreign.ID + 1} {
			_, err := st.store.Workouts().GetRoute(ctx, st.user.ID, id)
			require.ErrorIs(t, err, store.ErrNotFound, "workout %d", id)
		}

		require.Equal(t, lyonRoute(), st.mustGetRoute(ctx, t, st.other.ID, foreign.ID))
	})
}

// runWorkoutRoutesThumbnails runs the cases of Thumbnails.
func runWorkoutRoutesThumbnails(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given workouts with routes, a workout without route, a workout with a route of another user
	// and an unknown id, then Thumbnails returns the polylines and bounding boxes of the routes of
	// the user only, by workout id, without their encoded routes.
	t.Run("ThumbnailsReturnsTheRoutesOfTheUserWithoutTheirEncoding", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		first := st.mustUpsert(ctx, t, st.user.ID, st.run("a", workoutsTime))
		second := st.mustUpsert(ctx, t, st.user.ID, st.run("b", workoutsTime.Add(time.Hour)))
		bare := st.mustUpsert(ctx, t, st.user.ID, st.run("c", workoutsTime.Add(2*time.Hour)))
		foreign := st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("a", workoutsTime))

		st.mustSetRoute(ctx, t, st.user.ID, first.ID, lyonRoute())
		st.mustSetRoute(ctx, t, st.user.ID, second.ID, parisRoute())
		st.mustSetRoute(ctx, t, st.other.ID, foreign.ID, lyonRoute())

		got, err := st.store.Workouts().Thumbnails(ctx, st.user.ID,
			[]int64{second.ID, foreign.ID, bare.ID, first.ID, foreign.ID + 100})
		require.NoError(t, err)
		require.Equal(t, []store.RouteThumbnail{
			thumbnailOf(first.ID, lyonRoute()),
			thumbnailOf(second.ID, parisRoute()),
		}, got)
	})

	// Given no workout id, then Thumbnails returns none.
	t.Run("ThumbnailsOfNoWorkoutIsEmpty", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)

		got, err := st.store.Workouts().Thumbnails(t.Context(), st.user.ID, nil)
		require.NoError(t, err)
		require.Empty(t, got)
	})
}

// runWorkoutRoutesDelete runs the cases of the removal of routes.
func runWorkoutRoutesDelete(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given a workout with a route, when the workout is removed, then its route goes with it.
	t.Run("DeleteByUserRemovesTheRoutesOfTheWorkouts", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		workout := st.mustUpsert(ctx, t, st.user.ID, st.run("a", workoutsTime))
		st.mustSetRoute(ctx, t, st.user.ID, workout.ID, lyonRoute())

		deleted, err := st.store.Workouts().DeleteByUser(ctx, st.user.ID, 10)
		require.NoError(t, err)
		require.Equal(t, int64(1), deleted)

		_, err = st.store.Workouts().GetRoute(ctx, st.user.ID, workout.ID)
		require.ErrorIs(t, err, store.ErrNotFound)

		routes, err := st.store.Workouts().DeleteRoutesByUser(ctx, st.user.ID, 10)
		require.NoError(t, err)
		require.Zero(t, routes, "no route is left")
	})

	// Given three routes of a user and a route of another user, when DeleteRoutesByUser runs with a
	// limit of two, then each call removes at most two routes, the workouts stay, and the other
	// user keeps their route.
	t.Run("DeleteRoutesByUserRemovesTheRoutesInBatches", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		var ids []int64

		for i, key := range []string{"a", "b", "c"} {
			workout := st.mustUpsert(ctx, t, st.user.ID, st.run(key, workoutsTime.Add(time.Duration(i)*time.Hour)))
			st.mustSetRoute(ctx, t, st.user.ID, workout.ID, lyonRoute())
			ids = append(ids, workout.ID)
		}

		foreign := st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("a", workoutsTime))
		st.mustSetRoute(ctx, t, st.other.ID, foreign.ID, parisRoute())

		var removed []int64

		for {
			deleted, err := st.store.Workouts().DeleteRoutesByUser(ctx, st.user.ID, 2)
			require.NoError(t, err)

			removed = append(removed, deleted)

			if deleted < 2 {
				break
			}
		}

		require.Equal(t, []int64{2, 1}, removed)

		thumbnails, err := st.store.Workouts().Thumbnails(ctx, st.user.ID, ids)
		require.NoError(t, err)
		require.Empty(t, thumbnails)
		require.Len(t, st.mustListAll(ctx, t, st.user.ID), 3, "the workouts stay")
		require.Equal(t, parisRoute(), st.mustGetRoute(ctx, t, st.other.ID, foreign.ID))

		_, err = st.store.Workouts().DeleteRoutesByUser(ctx, st.user.ID, 0)
		require.ErrorIs(t, err, store.ErrInvalid)
	})
}

// runWorkoutRoutesDeleteByScope runs the cases of the routes that a deletion of a scope removes
// before their workouts (Deletion and block rules, Data and API notes).
func runWorkoutRoutesDeleteByScope(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	hour := func(n int) time.Time { return workoutsTime.Add(time.Duration(n) * time.Hour) }

	// Given runs of the watch with routes an hour apart and one without route, a run of the phone
	// with a route, and a run with a route of another user, when DeleteRoutesByScope runs for the
	// watch until two hours later with a limit of one, until a call removes none, each call after
	// the cursor that the previous one returned, then each call removes one route of a run of the
	// watch that starts in the range, the run that starts at To keeps its route, every workout stays,
	// and the phone and the other user keep their routes.
	t.Run("DeleteRoutesByScopeRemovesTheRoutesOfTheSourceAndRangeInBatches", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		withRoute := func(userID int64, workout store.NewWorkout, route store.WorkoutRoute) int64 {
			stored := st.mustUpsert(ctx, t, userID, workout)
			st.mustSetRoute(ctx, t, userID, stored.ID, route)

			return stored.ID
		}

		onPhone := st.run("phone", hour(0))
		onPhone.SourceID = st.phone.ID

		first := withRoute(st.user.ID, st.run("first", hour(0)), lyonRoute())
		second := withRoute(st.user.ID, st.run("second", hour(1)), lyonRoute())
		atTo := withRoute(st.user.ID, st.run("at to", hour(2)), lyonRoute())
		st.mustUpsert(ctx, t, st.user.ID, st.run("without route", hour(0).Add(30*time.Minute)))
		phone := withRoute(st.user.ID, onPhone, parisRoute())
		foreign := withRoute(st.other.ID, st.foreignRun("foreign", hour(0)), parisRoute())

		scope := store.Scope{SourceID: st.source.ID, To: hour(2)}

		var (
			removed []int64
			after   store.ScopeCursor
		)

		for {
			deleted, next, err := st.store.Workouts().DeleteRoutesByScope(ctx, st.user.ID, scope, after, 1)
			require.NoError(t, err)

			removed = append(removed, deleted)
			after = next

			if deleted == 0 {
				break
			}
		}

		require.Equal(t, []int64{1, 1, 0}, removed)

		thumbnails, err := st.store.Workouts().Thumbnails(ctx, st.user.ID, []int64{first, second, atTo, phone})
		require.NoError(t, err)
		require.Equal(t, []store.RouteThumbnail{thumbnailOf(atTo, lyonRoute()), thumbnailOf(phone, parisRoute())}, thumbnails)
		require.Len(t, st.mustListAll(ctx, t, st.user.ID), 5, "the workouts stay")
		require.Equal(t, parisRoute(), st.mustGetRoute(ctx, t, st.other.ID, foreign))
	})

	// Given runs of the watch with routes an hour apart, when DeleteRoutesByScope runs for the watch
	// after a cursor, then it removes only the routes of the runs after it, by id, and returns the
	// cursor of the last run whose route it removed, or the cursor it was given when it removes none.
	t.Run("DeleteRoutesByScopeRemovesTheRoutesAfterTheCursor", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		var ids []int64

		for i, key := range []string{"a", "b", "c"} {
			workout := st.mustUpsert(ctx, t, st.user.ID, st.run(key, hour(i)))
			st.mustSetRoute(ctx, t, st.user.ID, workout.ID, lyonRoute())
			ids = append(ids, workout.ID)
		}

		errRollback := errors.New("roll back")

		for _, tc := range []struct {
			name     string
			scope    store.Scope
			after    store.ScopeCursor
			wantLeft []int64
			wantEnd  store.ScopeCursor
		}{
			{"SourceAfterA", store.Scope{SourceID: st.source.ID}, store.ScopeCursor{ID: ids[0]}, ids[:1], store.ScopeCursor{ID: ids[2]}},
			{"SourceInARangeAfterA", store.Scope{SourceID: st.source.ID, To: hour(2)}, store.ScopeCursor{ID: ids[0]}, []int64{ids[0], ids[2]}, store.ScopeCursor{ID: ids[1]}},
			{"SourceAfterC", store.Scope{SourceID: st.source.ID}, store.ScopeCursor{ID: ids[2]}, ids, store.ScopeCursor{ID: ids[2]}},
		} {
			t.Run(tc.name, func(t *testing.T) {
				t.Parallel()

				var (
					left []int64
					end  store.ScopeCursor
				)

				// Each case rolls back, so that each case finds every route.
				err := st.store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
					var err error

					if _, end, err = tx.Workouts().DeleteRoutesByScope(ctx, st.user.ID, tc.scope, tc.after, 10); err != nil {
						return err
					}

					thumbnails, err := tx.Workouts().Thumbnails(ctx, st.user.ID, ids)
					if err != nil {
						return err
					}

					for _, thumbnail := range thumbnails {
						left = append(left, thumbnail.WorkoutID)
					}

					return errRollback
				})
				require.ErrorIs(t, err, errRollback)
				require.Equal(t, tc.wantLeft, left)
				require.Equal(t, tc.wantEnd, end)
			})
		}
	})

	// Given a run with a route, when DeleteRoutesByScope runs for a scope with a type, which no
	// workout has, or a source of another user, then it removes nothing, and it refuses a limit below
	// 1, a scope without source and type, and a To that is not after From.
	t.Run("DeleteRoutesByScopeRemovesNothingOutOfTheScopeAndRefusesAnInvalidOne", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		workout := st.mustUpsert(ctx, t, st.user.ID, st.run("a", hour(0)))
		st.mustSetRoute(ctx, t, st.user.ID, workout.ID, lyonRoute())

		heart, err := st.store.MetricTypes().EnsureUncurated(ctx, "HKQuantityTypeIdentifierHeartRate", catalog.KindQuantity, "count/min")
		require.NoError(t, err)

		for _, scope := range []store.Scope{{SourceID: st.source.ID, TypeID: heart.ID}, {SourceID: st.foreign.ID}} {
			deleted, _, err := st.store.Workouts().DeleteRoutesByScope(ctx, st.user.ID, scope, store.ScopeCursor{}, 10)
			require.NoError(t, err)
			require.Zero(t, deleted, "scope %+v", scope)
		}

		for _, tc := range []struct {
			scope store.Scope
			limit int
		}{
			{store.Scope{SourceID: st.source.ID}, 0},
			{store.Scope{From: hour(0), To: hour(1)}, 10},
			{store.Scope{SourceID: st.source.ID, From: hour(1), To: hour(1)}, 10},
		} {
			_, _, err := st.store.Workouts().DeleteRoutesByScope(ctx, st.user.ID, tc.scope, store.ScopeCursor{}, tc.limit)
			require.ErrorIs(t, err, store.ErrInvalid, "scope %+v, limit %d", tc.scope, tc.limit)
		}

		require.Equal(t, lyonRoute(), st.mustGetRoute(ctx, t, st.user.ID, workout.ID))
	})
}
