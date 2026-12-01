package storetest

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
)

// workoutsTime has sub-millisecond digits and a non-UTC zone, so that the suite checks that the
// times of a workout and of its events are truncated to the millisecond and returned in UTC.
var workoutsTime = time.Date(2026, 11, 12, 18, 5, 0, 456_789_123, time.FixedZone("CET", 3600))

// workoutsUTC is workoutsTime truncated to the millisecond, in UTC.
var workoutsUTC = time.Date(2026, 11, 12, 17, 5, 0, 456_000_000, time.UTC)

// allWorkouts is a range that holds every workout of the suite.
var allWorkouts = store.WorkoutsQuery{From: time.Unix(0, 0), To: time.Date(2100, 1, 1, 0, 0, 0, 0, time.UTC)}

// workoutsTest holds a store with two users, a watch source of each and a phone source of the first.
type workoutsTest struct {
	store   store.Store
	user    store.User
	other   store.User
	source  store.Source
	phone   store.Source
	foreign store.Source
}

func newWorkoutsTest(t *testing.T, newStore NewStoreFunc) workoutsTest {
	t.Helper()

	s := newStore(t, clock.NewFake(workoutsTime))
	ctx := t.Context()
	user := mustCreateUser(ctx, t, s.Users(), newUser("camille", "camille@example.com"))
	other := mustCreateUser(ctx, t, s.Users(), newUser("dominique", "dominique@example.com"))

	return workoutsTest{
		store:   s,
		user:    user,
		other:   other,
		source:  mustResolve(ctx, t, s.Sources(), user.ID, watchInfo, store.SourceWatch, workoutsTime),
		phone:   mustResolve(ctx, t, s.Sources(), user.ID, sourceInfo("iPhone de Camille", "iPhone"), store.SourcePhone, workoutsTime),
		foreign: mustResolve(ctx, t, s.Sources(), other.ID, watchInfo, store.SourceWatch, workoutsTime),
	}
}

// run returns a 30 minute run of the user of st from the XML export, keyed by key, starting at
// start, without totals, events or metadata, to store with the rule ignore.
func (st workoutsTest) run(key string, start time.Time) store.NewWorkout {
	return store.NewWorkout{
		Workout: store.Workout{
			SourceID:     st.source.ID,
			Origin:       store.OriginXML,
			Activity:     "running",
			Start:        start,
			End:          start.Add(30 * time.Minute),
			UTCOffset:    3600,
			Duration:     1800,
			LocationType: store.LocationUnknown,
			ImportID:     42,
			NaturalKey:   []byte(key),
		},
		OnConflict: store.ConflictIgnore,
	}
}

// fullRun returns a run of the user of st from Health Auto Export, keyed by key, with every field of
// FR-4 of Storage and aggregates set, to store with the rule update.
func (st workoutsTest) fullRun(key string) store.NewWorkout {
	workout := st.run(key, workoutsTime)
	workout.Origin = store.OriginHAE
	workout.ExternalID = "9B2C7E14-5A3D-4F8B-B1E6-3C0D9A7F2E58"
	workout.End = workoutsTime.Add(47 * time.Minute)
	workout.UTCOffset = -16200
	workout.Duration = 2700.5
	workout.Distance = ptr(8012.25)
	workout.ActiveEnergy = ptr(612.5)
	workout.TotalEnergy = ptr(689.75)
	workout.ElevationGain = ptr(84.5)
	workout.ElevationLoss = ptr(0)
	workout.AvgHeartRate = ptr(152.5)
	workout.MaxHeartRate = ptr(181)
	workout.Indoor = boolPtr(false)
	workout.LocationType = store.LocationOutdoor
	workout.Events = []store.WorkoutEvent{
		{Type: store.WorkoutEventSegment, Start: workoutsTime, End: workoutsTime.Add(20 * time.Minute)},
		{Type: store.WorkoutEventLap, Start: workoutsTime, End: workoutsTime.Add(5*time.Minute + 30*time.Second)},
		{Type: store.WorkoutEventPause, Start: workoutsTime.Add(21 * time.Minute), End: workoutsTime.Add(21 * time.Minute)},
		{Type: store.WorkoutEventResume, Start: workoutsTime.Add(23 * time.Minute), End: workoutsTime.Add(23 * time.Minute)},
		{Type: store.WorkoutEventMarker, Start: workoutsTime.Add(30 * time.Minute), End: workoutsTime.Add(30 * time.Minute)},
	}
	workout.Metadata = json.RawMessage(`{"HKMetadataKeyWeatherTemperature":"12 degC","HKElevationAscended":"8450 cm"}`)
	workout.ImportID = 7
	workout.OnConflict = store.ConflictUpdate

	return workout
}

// foreignRun is run for the other user of st.
func (st workoutsTest) foreignRun(key string, start time.Time) store.NewWorkout {
	workout := st.run(key, start)
	workout.SourceID = st.foreign.ID

	return workout
}

func (st workoutsTest) mustUpsert(ctx context.Context, t *testing.T, userID int64, workout store.NewWorkout) store.WorkoutUpsert {
	t.Helper()

	got, err := st.store.Workouts().Upsert(ctx, userID, workout)
	require.NoError(t, err)

	return got
}

func (st workoutsTest) mustGet(ctx context.Context, t *testing.T, userID, id int64) store.Workout {
	t.Helper()

	got, err := st.store.Workouts().Get(ctx, userID, id)
	require.NoError(t, err)

	return got
}

// mustListAll returns every workout of userID, read in pages of two, so that a list of a few
// workouts takes several pages.
func (st workoutsTest) mustListAll(ctx context.Context, t *testing.T, userID int64) []store.Workout {
	t.Helper()

	const pageSize = 2

	query := allWorkouts
	query.Limit = pageSize

	var all []store.Workout

	for {
		page, err := st.store.Workouts().List(ctx, userID, query)
		require.NoError(t, err)
		require.LessOrEqual(t, len(page), pageSize)

		all = append(all, page...)

		if len(page) < pageSize {
			return all
		}

		query.After = page[len(page)-1].Cursor()
	}
}

// storedWorkout returns workout as the store returns it for userID, with id.
func storedWorkout(workout store.NewWorkout, userID, id int64) store.Workout {
	got := workout.Workout
	got.ID = id
	got.UserID = userID
	got.Start = got.Start.UTC().Truncate(time.Millisecond)
	got.End = got.End.UTC().Truncate(time.Millisecond)

	if len(got.Events) == 0 {
		got.Events = nil
	} else {
		got.Events = make([]store.WorkoutEvent, len(workout.Events))
		for i, event := range workout.Events {
			event.Start = event.Start.UTC().Truncate(time.Millisecond)
			event.End = event.End.UTC().Truncate(time.Millisecond)
			got.Events[i] = event
		}
	}

	return got
}

func boolPtr(v bool) *bool {
	return &v
}

// RunWorkouts runs the WorkoutsRepository contract against the stores returned by newStore.
func RunWorkouts(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	runWorkoutsUpsert(t, newStore)
	runWorkoutsConflicts(t, newStore)
	runWorkoutsInvalid(t, newStore)
	runWorkoutsList(t, newStore)
	runWorkoutsGet(t, newStore)
	runWorkoutsDelete(t, newStore)
	runWorkoutsDeleteByKey(t, newStore)
	runWorkoutsDuplicates(t, newStore)
	runWorkoutsMoveSource(t, newStore)
	runWorkoutsDeleteByScope(t, newStore)
	runWorkoutsDeleteByIDs(t, newStore)
	runWorkoutsExtent(t, newStore)
}

// runWorkoutsUpsert runs the cases of the workouts stored by an upsert.
func runWorkoutsUpsert(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given a workout with every field of FR-4, events and metadata included, when Upsert runs, then
	// it is inserted with every field, its times and those of its events in UTC with millisecond
	// precision, and the result gives its id.
	t.Run("UpsertStoresEveryFieldOfTheWorkout", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		workout := st.fullRun("full")
		workout.NaturalKey = []byte{0x00, 0xff, 0x10, 0x80}

		got := st.mustUpsert(ctx, t, st.user.ID, workout)
		require.Equal(t, store.OutcomeInserted, got.Outcome)
		require.NotZero(t, got.ID)

		stored := st.mustGet(ctx, t, st.user.ID, got.ID)
		require.Equal(t, workoutsUTC, stored.Start)
		require.Equal(t, workoutsUTC, stored.Events[0].Start)
		require.Equal(t, storedWorkout(workout, st.user.ID, got.ID), stored)
	})

	// Given a workout without totals, indoor flag, events or metadata, then they come back nil.
	t.Run("UpsertStoresAWorkoutWithoutOptionalFields", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		workout := st.run("bare", workoutsTime)
		workout.Events = []store.WorkoutEvent{}

		got := st.mustUpsert(ctx, t, st.user.ID, workout)
		require.Equal(t, store.OutcomeInserted, got.Outcome)

		stored := st.mustGet(ctx, t, st.user.ID, got.ID)
		require.Equal(t, storedWorkout(workout, st.user.ID, got.ID), stored)
		require.Nil(t, stored.Distance)
		require.Nil(t, stored.Indoor)
		require.Nil(t, stored.Events)
		require.Nil(t, stored.Metadata)
	})

	// Given the natural key of a workout of another user, then the workout is inserted, and each
	// user lists only their own.
	t.Run("UpsertOfTheNaturalKeyOfAnotherUserInserts", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		foreign := st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("a", workoutsTime))

		mine := st.run("a", workoutsTime.Add(time.Hour))
		got := st.mustUpsert(ctx, t, st.user.ID, mine)
		require.Equal(t, store.OutcomeInserted, got.Outcome)
		require.NotEqual(t, foreign.ID, got.ID)

		require.Equal(t, []store.Workout{storedWorkout(mine, st.user.ID, got.ID)}, st.mustListAll(ctx, t, st.user.ID))

		others := st.mustListAll(ctx, t, st.other.ID)
		require.Len(t, others, 1)
		require.Equal(t, foreign.ID, others[0].ID)
	})
}

// runWorkoutsConflicts runs the cases of the conflict rules.
func runWorkoutsConflicts(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given the rule update and a natural key already stored, then every field of the workout is
	// replaced, it keeps its id, so that its route stays attached, and the result says updated. The
	// origin and external id stay, since they make the natural key.
	t.Run("UpdateReplacesTheStoredWorkoutAndKeepsItsID", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		first := st.mustUpsert(ctx, t, st.user.ID, st.fullRun("hae"))

		again := st.run("hae", workoutsTime.Add(time.Minute))
		again.Origin = store.OriginHAE
		again.Activity = "trail_running"
		again.ExternalID = "9B2C7E14-5A3D-4F8B-B1E6-3C0D9A7F2E58"
		again.Distance = ptr(8100)
		again.Indoor = boolPtr(true)
		again.LocationType = store.LocationIndoor
		again.Events = []store.WorkoutEvent{{Type: store.WorkoutEventLap, Start: workoutsTime, End: workoutsTime.Add(time.Minute)}}
		again.ImportID = 8
		again.OnConflict = store.ConflictUpdate

		got := st.mustUpsert(ctx, t, st.user.ID, again)
		require.Equal(t, store.WorkoutUpsert{ID: first.ID, Outcome: store.OutcomeUpdated}, got)

		require.Equal(t, []store.Workout{storedWorkout(again, st.user.ID, first.ID)}, st.mustListAll(ctx, t, st.user.ID))
	})

	// Given the rule update and a stored workout, then the same workout, also from another import,
	// counts as a duplicate and leaves it unchanged, import id included, so that a source that sends
	// its workouts again rewrites nothing. A change of any other field counts as updated and replaces
	// every field.
	t.Run("UpdateOfAnUnchangedWorkoutIsADuplicate", func(t *testing.T) {
		t.Parallel()

		cases := []struct {
			name    string
			change  func(st workoutsTest, w *store.NewWorkout)
			updated bool
		}{
			{"SameWorkout", func(workoutsTest, *store.NewWorkout) {}, false},
			{"OtherImportOnly", func(_ workoutsTest, w *store.NewWorkout) { w.ImportID = 8 }, false},
			{"Source", func(st workoutsTest, w *store.NewWorkout) { w.SourceID = st.phone.ID }, true},
			{"Origin", func(_ workoutsTest, w *store.NewWorkout) { w.Origin = store.OriginNative }, true},
			{"ExternalID", func(_ workoutsTest, w *store.NewWorkout) { w.ExternalID = "other" }, true},
			{"Activity", func(_ workoutsTest, w *store.NewWorkout) { w.Activity = "trail_running" }, true},
			{"Start", func(_ workoutsTest, w *store.NewWorkout) { w.Start = w.Start.Add(time.Second) }, true},
			{"End", func(_ workoutsTest, w *store.NewWorkout) { w.End = w.End.Add(time.Second) }, true},
			{"UTCOffset", func(_ workoutsTest, w *store.NewWorkout) { w.UTCOffset = 3600 }, true},
			{"Duration", func(_ workoutsTest, w *store.NewWorkout) { w.Duration = 2701 }, true},
			{"Distance", func(_ workoutsTest, w *store.NewWorkout) { w.Distance = nil }, true},
			{"ActiveEnergy", func(_ workoutsTest, w *store.NewWorkout) { w.ActiveEnergy = ptr(600) }, true},
			{"TotalEnergy", func(_ workoutsTest, w *store.NewWorkout) { w.TotalEnergy = nil }, true},
			{"ElevationGain", func(_ workoutsTest, w *store.NewWorkout) { w.ElevationGain = ptr(85) }, true},
			{"ElevationLoss", func(_ workoutsTest, w *store.NewWorkout) { w.ElevationLoss = nil }, true},
			{"AvgHeartRate", func(_ workoutsTest, w *store.NewWorkout) { w.AvgHeartRate = ptr(150) }, true},
			{"MaxHeartRate", func(_ workoutsTest, w *store.NewWorkout) { w.MaxHeartRate = nil }, true},
			{"Indoor", func(_ workoutsTest, w *store.NewWorkout) { w.Indoor = nil }, true},
			{"LocationType", func(_ workoutsTest, w *store.NewWorkout) { w.LocationType = store.LocationUnknown }, true},
			{"Events", func(_ workoutsTest, w *store.NewWorkout) { w.Events = w.Events[1:] }, true},
			{"NoMetadata", func(_ workoutsTest, w *store.NewWorkout) { w.Metadata = nil }, true},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				t.Parallel()

				st := newWorkoutsTest(t, newStore)
				ctx := t.Context()

				first := st.mustUpsert(ctx, t, st.user.ID, st.fullRun("hae"))
				before := st.mustListAll(ctx, t, st.user.ID)

				again := st.fullRun("hae")
				tc.change(st, &again)

				got := st.mustUpsert(ctx, t, st.user.ID, again)

				if !tc.updated {
					require.Equal(t, store.WorkoutUpsert{ID: first.ID, Outcome: store.OutcomeDuplicate}, got)
					require.Equal(t, before, st.mustListAll(ctx, t, st.user.ID))

					return
				}

				require.Equal(t, store.WorkoutUpsert{ID: first.ID, Outcome: store.OutcomeUpdated}, got)
				require.Equal(t, []store.Workout{storedWorkout(again, st.user.ID, first.ID)}, st.mustListAll(ctx, t, st.user.ID))
			})
		}
	})

	// Given the rule ignore and a natural key already stored, then the workout counts as a duplicate
	// of the stored one, whose id the result gives, and the stored one is unchanged.
	t.Run("IgnoreKeepsTheStoredWorkout", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		first := st.mustUpsert(ctx, t, st.user.ID, st.run("xml", workoutsTime))
		before := st.mustListAll(ctx, t, st.user.ID)

		again := st.fullRun("xml")
		again.OnConflict = store.ConflictIgnore

		got := st.mustUpsert(ctx, t, st.user.ID, again)
		require.Equal(t, store.WorkoutUpsert{ID: first.ID, Outcome: store.OutcomeDuplicate}, got)

		require.Equal(t, before, st.mustListAll(ctx, t, st.user.ID))
	})
}

// runWorkoutsInvalid runs the cases of the workouts that Upsert refuses.
func runWorkoutsInvalid(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	cases := []struct {
		name  string
		spoil func(st workoutsTest, w *store.NewWorkout)
	}{
		{"SourceOfAnotherUser", func(st workoutsTest, w *store.NewWorkout) { w.SourceID = st.foreign.ID }},
		{"UnknownSource", func(st workoutsTest, w *store.NewWorkout) { w.SourceID = st.source.ID + st.foreign.ID + 1 }},
		{"EmptyNaturalKey", func(_ workoutsTest, w *store.NewWorkout) { w.NaturalKey = nil }},
		{"RuleOfASample", func(_ workoutsTest, w *store.NewWorkout) { w.OnConflict = store.ConflictReplace }},
		{"UnknownRule", func(_ workoutsTest, w *store.NewWorkout) { w.OnConflict = "merge" }},
		{"UnknownOrigin", func(_ workoutsTest, w *store.NewWorkout) { w.Origin = "csv" }},
		{"EmptyActivity", func(_ workoutsTest, w *store.NewWorkout) { w.Activity = "" }},
		{"EndBeforeStart", func(_ workoutsTest, w *store.NewWorkout) { w.End = w.Start.Add(-time.Millisecond) }},
		{"NegativeDuration", func(_ workoutsTest, w *store.NewWorkout) { w.Duration = -1 }},
		{"UnknownLocationType", func(_ workoutsTest, w *store.NewWorkout) { w.LocationType = "space" }},
		{"UnknownEventType", func(_ workoutsTest, w *store.NewWorkout) {
			w.Events = []store.WorkoutEvent{{Type: "split", Start: w.Start, End: w.Start}}
		}},
		{"EventEndBeforeStart", func(_ workoutsTest, w *store.NewWorkout) {
			w.Events = []store.WorkoutEvent{{Type: store.WorkoutEventLap, Start: w.Start, End: w.Start.Add(-time.Millisecond)}}
		}},
		{"MetadataNotJSON", func(_ workoutsTest, w *store.NewWorkout) { w.Metadata = json.RawMessage(`{"a":`) }},
		{"MetadataNotAnObject", func(_ workoutsTest, w *store.NewWorkout) { w.Metadata = json.RawMessage(`[1]`) }},
	}

	// Given an invalid workout, then Upsert answers ErrInvalid and writes nothing, also in a WithTx
	// whose caller commits despite the error.
	for _, tc := range cases {
		t.Run("UpsertRefusesAWorkoutWith"+tc.name, func(t *testing.T) {
			t.Parallel()

			st := newWorkoutsTest(t, newStore)
			ctx := t.Context()

			bad := st.run("bad", workoutsTime)
			tc.spoil(st, &bad)

			_, err := st.store.Workouts().Upsert(ctx, st.user.ID, bad)
			require.ErrorIs(t, err, store.ErrInvalid)

			require.NoError(t, st.store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
				_, err := tx.Workouts().Upsert(ctx, st.user.ID, bad)
				require.ErrorIs(t, err, store.ErrInvalid)

				return nil
			}))

			require.Empty(t, st.mustListAll(ctx, t, st.user.ID))
			require.Empty(t, st.mustListAll(ctx, t, st.other.ID))
		})
	}

	// Given a stored workout and the rule update, when a workout of its natural key has a source of
	// another user, then Upsert answers ErrInvalid and the stored workout is unchanged.
	t.Run("UpdateWithASourceOfAnotherUserChangesNothing", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		st.mustUpsert(ctx, t, st.user.ID, st.fullRun("hae"))
		before := st.mustListAll(ctx, t, st.user.ID)

		again := st.fullRun("hae")
		again.SourceID = st.foreign.ID
		again.Distance = ptr(1)

		_, err := st.store.Workouts().Upsert(ctx, st.user.ID, again)
		require.ErrorIs(t, err, store.ErrInvalid)

		require.Equal(t, before, st.mustListAll(ctx, t, st.user.ID))
	})

	// Given an unknown user, then Upsert answers ErrInvalid, since no source belongs to them.
	t.Run("UpsertRefusesAnUnknownUser", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)

		_, err := st.store.Workouts().Upsert(t.Context(), st.user.ID+st.other.ID+1, st.run("a", workoutsTime))
		require.ErrorIs(t, err, store.ErrInvalid)
	})
}

// runWorkoutsList runs the cases of List.
func runWorkoutsList(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given workouts of a user inserted out of order, and a workout of another user, when List reads
	// a range in pages, then it returns the workouts of that user whose start is in the range, most
	// recent first by start then id, each once.
	t.Run("ListReturnsTheWorkoutsOfTheUserInTheRangeMostRecentFirstInPages", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		at := func(days int) time.Time { return workoutsTime.AddDate(0, 0, days) }

		for _, workout := range []store.NewWorkout{
			st.run("before", at(-1)),
			st.run("third", at(3)),
			st.run("first-a", at(0)),
			st.run("second", at(1)),
			st.run("first-b", at(0)),
			st.run("to", at(4)),
		} {
			st.mustUpsert(ctx, t, st.user.ID, workout)
		}

		st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("foreign", at(2)))

		query := store.WorkoutsQuery{From: at(0), To: at(4), Limit: 2}

		var keys []string

		for range 3 {
			page, err := st.store.Workouts().List(ctx, st.user.ID, query)
			require.NoError(t, err)
			require.LessOrEqual(t, len(page), 2)

			for _, workout := range page {
				require.Equal(t, st.user.ID, workout.UserID)
				keys = append(keys, string(workout.NaturalKey))
			}

			if len(page) > 0 {
				query.After = page[len(page)-1].Cursor()
			}
		}

		require.Equal(t, []string{"third", "second", "first-b", "first-a"}, keys)
	})

	// Given a limit below 1 or a range whose end is not after its start, then List answers
	// ErrInvalid.
	t.Run("ListRefusesAnInvalidQuery", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		for _, query := range []store.WorkoutsQuery{
			{From: workoutsTime, To: workoutsTime.Add(time.Hour), Limit: 0},
			{From: workoutsTime, To: workoutsTime, Limit: 10},
		} {
			_, err := st.store.Workouts().List(ctx, st.user.ID, query)
			require.ErrorIs(t, err, store.ErrInvalid)
		}
	})
}

// runWorkoutsGet runs the cases of Get.
func runWorkoutsGet(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given the id of a workout of another user, or an unknown id, then Get answers ErrNotFound.
	t.Run("GetAnswersNotFoundForAWorkoutOfAnotherUser", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		foreign := st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("a", workoutsTime))

		_, err := st.store.Workouts().Get(ctx, st.user.ID, foreign.ID)
		require.ErrorIs(t, err, store.ErrNotFound)

		_, err = st.store.Workouts().Get(ctx, st.other.ID, foreign.ID+1)
		require.ErrorIs(t, err, store.ErrNotFound)

		require.Equal(t, st.other.ID, st.mustGet(ctx, t, st.other.ID, foreign.ID).UserID)
	})
}

// runWorkoutsDelete runs the cases of DeleteByUser.
func runWorkoutsDelete(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given three workouts of a user and a workout of another user, when DeleteByUser runs with a
	// limit of two, then each call removes at most two workouts, and the other user keeps theirs.
	t.Run("DeleteByUserRemovesTheWorkoutsInBatches", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		for _, key := range []string{"a", "b", "c"} {
			st.mustUpsert(ctx, t, st.user.ID, st.run(key, workoutsTime))
		}

		st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("a", workoutsTime))

		var removed []int64

		for {
			deleted, err := st.store.Workouts().DeleteByUser(ctx, st.user.ID, 2)
			require.NoError(t, err)

			removed = append(removed, deleted)

			if deleted < 2 {
				break
			}
		}

		require.Equal(t, []int64{2, 1}, removed)
		require.Empty(t, st.mustListAll(ctx, t, st.user.ID))
		require.Len(t, st.mustListAll(ctx, t, st.other.ID), 1)

		_, err := st.store.Workouts().DeleteByUser(ctx, st.user.ID, 0)
		require.ErrorIs(t, err, store.ErrInvalid)
	})
}

// runWorkoutsDeleteByKey runs the cases of DeleteByKey.
func runWorkoutsDeleteByKey(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given two workouts of a user, one with a route, when DeleteByKey removes the one with the
	// route, then it returns it, its route is gone with it, and the other workout stays.
	t.Run("DeleteByKeyRemovesTheWorkoutWithItsRoute", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		full := st.fullRun("full")
		removed := st.mustUpsert(ctx, t, st.user.ID, full)
		kept := st.mustUpsert(ctx, t, st.user.ID, st.run("kept", workoutsTime.Add(time.Hour)))
		st.mustSetRoute(ctx, t, st.user.ID, removed.ID, lyonRoute())

		got, err := st.store.Workouts().DeleteByKey(ctx, st.user.ID, []byte("full"))
		require.NoError(t, err)
		require.Equal(t, storedWorkout(full, st.user.ID, removed.ID), got)

		_, err = st.store.Workouts().Get(ctx, st.user.ID, removed.ID)
		require.ErrorIs(t, err, store.ErrNotFound)

		_, err = st.store.Workouts().GetRoute(ctx, st.user.ID, removed.ID)
		require.ErrorIs(t, err, store.ErrNotFound)

		listed := st.mustListAll(ctx, t, st.user.ID)
		require.Len(t, listed, 1)
		require.Equal(t, kept.ID, listed[0].ID)
	})

	// Given a key that no workout of the user has, when DeleteByKey runs, then it returns
	// ErrNotFound and removes nothing.
	t.Run("DeleteByKeyOfAnUnknownKeyReturnsNotFound", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		st.mustUpsert(ctx, t, st.user.ID, st.run("a", workoutsTime))

		_, err := st.store.Workouts().DeleteByKey(ctx, st.user.ID, []byte("b"))
		require.ErrorIs(t, err, store.ErrNotFound)
		require.Len(t, st.mustListAll(ctx, t, st.user.ID), 1)
	})

	// Given a workout with a route of another user, when the user deletes its key, then nothing of
	// the other user is removed: the user's own workout of that key goes, and a key that only the
	// other user has returns ErrNotFound.
	t.Run("DeleteByKeyNeverRemovesAWorkoutOfAnotherUser", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		st.mustUpsert(ctx, t, st.user.ID, st.run("shared", workoutsTime))
		foreign := st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("shared", workoutsTime))
		st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("theirs", workoutsTime.Add(time.Hour)))
		st.mustSetRoute(ctx, t, st.other.ID, foreign.ID, parisRoute())

		_, err := st.store.Workouts().DeleteByKey(ctx, st.user.ID, []byte("theirs"))
		require.ErrorIs(t, err, store.ErrNotFound)

		got, err := st.store.Workouts().DeleteByKey(ctx, st.user.ID, []byte("shared"))
		require.NoError(t, err)
		require.Equal(t, st.user.ID, got.UserID)

		require.Len(t, st.mustListAll(ctx, t, st.other.ID), 2)
		require.Equal(t, parisRoute(), st.mustGetRoute(ctx, t, st.other.ID, foreign.ID))
	})
}

// runWorkoutsDuplicates runs the cases of the duplicate workouts (FR-11 of Deduplication and source
// priority).
func runWorkoutsDuplicates(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given a phone run set as a duplicate of a watch run, when List reads the workouts, then it
	// leaves the duplicate out unless asked for the duplicates, and each workout says which one it
	// duplicates. Given the duplicate set as kept again, then List returns it.
	t.Run("ListLeavesOutDuplicatesUnlessAskedForThem", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		watch := st.mustUpsert(ctx, t, st.user.ID, st.run("watch", workoutsTime))

		copied := st.run("phone", workoutsTime.Add(time.Minute))
		copied.SourceID = st.phone.ID
		phone := st.mustUpsert(ctx, t, st.user.ID, copied)

		require.NoError(t, st.store.Workouts().SetDuplicateOf(ctx, st.user.ID, phone.ID, watch.ID))

		require.Equal(t, []int64{watch.ID}, workoutIDs(st.mustListAll(ctx, t, st.user.ID)))

		query := allWorkouts
		query.Limit, query.WithDuplicates = 10, true

		all, err := st.store.Workouts().List(ctx, st.user.ID, query)
		require.NoError(t, err)
		require.Equal(t, []int64{phone.ID, watch.ID}, workoutIDs(all))
		require.Equal(t, watch.ID, all[0].DuplicateOf)
		require.Zero(t, all[1].DuplicateOf)
		require.Equal(t, watch.ID, st.mustGet(ctx, t, st.user.ID, phone.ID).DuplicateOf)

		require.NoError(t, st.store.Workouts().SetDuplicateOf(ctx, st.user.ID, phone.ID, 0))
		require.Equal(t, []int64{phone.ID, watch.ID}, workoutIDs(st.mustListAll(ctx, t, st.user.ID)))
		require.Zero(t, st.mustGet(ctx, t, st.user.ID, phone.ID).DuplicateOf)
	})

	// Given an id that the user has no workout of, then SetDuplicateOf answers ErrNotFound. Given a
	// kept workout that is the workout itself or that the user does not have, then it answers
	// ErrInvalid. It changes nothing then.
	t.Run("SetDuplicateOfRefusesAnUnknownWorkoutOrKeptWorkout", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		workout := st.mustUpsert(ctx, t, st.user.ID, st.run("watch", workoutsTime))
		foreign := st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("foreign", workoutsTime))

		err := st.store.Workouts().SetDuplicateOf(ctx, st.user.ID, foreign.ID, workout.ID)
		require.ErrorIs(t, err, store.ErrNotFound)

		err = st.store.Workouts().SetDuplicateOf(ctx, st.user.ID, workout.ID+foreign.ID, workout.ID)
		require.ErrorIs(t, err, store.ErrNotFound)

		for _, kept := range []int64{workout.ID, foreign.ID, workout.ID + foreign.ID} {
			err := st.store.Workouts().SetDuplicateOf(ctx, st.user.ID, workout.ID, kept)
			require.ErrorIs(t, err, store.ErrInvalid)
		}

		require.Zero(t, st.mustGet(ctx, t, st.user.ID, workout.ID).DuplicateOf)
		require.Zero(t, st.mustGet(ctx, t, st.other.ID, foreign.ID).DuplicateOf)
	})

	// Given workouts of a user around a range, a duplicate among them, and a workout of another user,
	// when ListStarting reads the range, then it returns every workout of that user whose start is
	// in the range, the duplicate included, by start then id.
	t.Run("ListStartingReturnsEveryWorkoutStartingInTheRange", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		from, to := workoutsUTC, workoutsUTC.Add(2*time.Hour)

		st.mustUpsert(ctx, t, st.user.ID, st.run("before", from.Add(-time.Millisecond)))
		late := st.mustUpsert(ctx, t, st.user.ID, st.run("late", to.Add(-time.Millisecond)))
		first := st.mustUpsert(ctx, t, st.user.ID, st.run("first", from))
		second := st.mustUpsert(ctx, t, st.user.ID, st.run("second", from))
		st.mustUpsert(ctx, t, st.user.ID, st.run("to", to))
		st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("foreign", from))

		require.NoError(t, st.store.Workouts().SetDuplicateOf(ctx, st.user.ID, second.ID, first.ID))

		got, err := st.store.Workouts().ListStarting(ctx, st.user.ID, from, to)
		require.NoError(t, err)
		require.Equal(t, []int64{first.ID, second.ID, late.ID}, workoutIDs(got))
		require.Equal(t, first.ID, got[1].DuplicateOf)
	})

	// Given duplicates of three kept workouts, and a duplicate of another user, when
	// ListDuplicatesOf reads the duplicates of two of them, then it returns those of that user, by
	// id.
	t.Run("ListDuplicatesOfReturnsTheDuplicatesOfTheKeptWorkouts", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		var ids []int64

		for _, key := range []string{"kept-a", "kept-b", "of-a", "of-b", "other-of-a", "kept-c", "of-c"} {
			ids = append(ids, st.mustUpsert(ctx, t, st.user.ID, st.run(key, workoutsTime)).ID)
		}

		keptA, keptB, ofA, ofB, otherOfA, keptC, ofC := ids[0], ids[1], ids[2], ids[3], ids[4], ids[5], ids[6]

		for duplicate, kept := range map[int64]int64{ofA: keptA, ofB: keptB, otherOfA: keptA, ofC: keptC} {
			require.NoError(t, st.store.Workouts().SetDuplicateOf(ctx, st.user.ID, duplicate, kept))
		}

		foreignKept := st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("foreign-kept", workoutsTime))
		foreignOf := st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("foreign-of", workoutsTime))
		require.NoError(t, st.store.Workouts().SetDuplicateOf(ctx, st.other.ID, foreignOf.ID, foreignKept.ID))

		got, err := st.store.Workouts().ListDuplicatesOf(ctx, st.user.ID, []int64{keptB, keptA, foreignKept.ID})
		require.NoError(t, err)
		require.Equal(t, []int64{ofA, ofB, otherOfA}, workoutIDs(got))

		got, err = st.store.Workouts().ListDuplicatesOf(ctx, st.user.ID, nil)
		require.NoError(t, err)
		require.Empty(t, got)
	})
}

// workoutIDs returns the ids of workouts, in their order.
func workoutIDs(workouts []store.Workout) []int64 {
	ids := make([]int64, 0, len(workouts))
	for _, workout := range workouts {
		ids = append(ids, workout.ID)
	}

	return ids
}

// runWorkoutsMoveSource runs the cases of the workouts that a merge of sources moves.
func runWorkoutsMoveSource(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given workouts of the watch and of the phone of a user, and of another user, then ListOfSource
	// returns at most limit workouts of a source of the user, by id, duplicates included, none for
	// the source of another user, and refuses a limit below 1.
	t.Run("ListOfSourceReturnsTheWorkoutsOfASourceByID", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		late := st.mustUpsert(ctx, t, st.user.ID, st.run("late", workoutsTime.Add(time.Hour)))
		onPhone := st.run("phone", workoutsTime)
		onPhone.SourceID = st.phone.ID
		phone := st.mustUpsert(ctx, t, st.user.ID, onPhone)
		early := st.mustUpsert(ctx, t, st.user.ID, st.run("early", workoutsTime.Add(-time.Hour)))
		require.NoError(t, st.store.Workouts().SetDuplicateOf(ctx, st.user.ID, early.ID, phone.ID))
		st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("foreign", workoutsTime))

		list := func(sourceID int64, limit int) []int64 {
			got, err := st.store.Workouts().ListOfSource(ctx, st.user.ID, sourceID, limit)
			require.NoError(t, err)

			return workoutIDs(got)
		}

		require.Equal(t, []int64{late.ID, early.ID}, list(st.source.ID, 10))
		require.Equal(t, []int64{late.ID}, list(st.source.ID, 1))
		require.Equal(t, []int64{phone.ID}, list(st.phone.ID, 10))
		require.Empty(t, list(st.foreign.ID, 10), "the source of another user")

		_, err := st.store.Workouts().ListOfSource(ctx, st.user.ID, st.source.ID, 0)
		require.ErrorIs(t, err, store.ErrInvalid)
	})

	// Given workouts of the phone, one with a route, and a workout of the watch, when MoveSource moves
	// the workouts of the phone to the watch, then a workout whose new key is free moves with it, its
	// route and its kept workout staying, and a workout whose new key the user has stored, that of
	// the watch or one moved before in the same call, is removed with its route and returned as it
	// was.
	t.Run("MoveSourceMovesTheWorkoutsAndRemovesThoseWhoseKeyIsStored", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		watch := st.mustUpsert(ctx, t, st.user.ID, st.run("watch", workoutsTime))

		onPhone := func(key string, start time.Time) store.WorkoutUpsert {
			workout := st.run(key, start)
			workout.SourceID = st.phone.ID

			return st.mustUpsert(ctx, t, st.user.ID, workout)
		}

		first := onPhone("first", workoutsTime.Add(-time.Hour))
		second := onPhone("second", workoutsTime.Add(time.Minute))
		third := onPhone("third", workoutsTime.Add(time.Hour))
		st.mustSetRoute(ctx, t, st.user.ID, first.ID, lyonRoute())
		st.mustSetRoute(ctx, t, st.user.ID, second.ID, parisRoute())
		require.NoError(t, st.store.Workouts().SetDuplicateOf(ctx, st.user.ID, second.ID, watch.ID))

		wantRemoved := []store.Workout{st.mustGet(ctx, t, st.user.ID, second.ID), st.mustGet(ctx, t, st.user.ID, third.ID)}
		wantMoved := st.mustGet(ctx, t, st.user.ID, first.ID)
		wantMoved.SourceID, wantMoved.NaturalKey = st.source.ID, []byte("first moved")

		removed, err := st.store.Workouts().MoveSource(ctx, st.user.ID, st.phone.ID, st.source.ID, []store.Move{
			{ID: first.ID, NaturalKey: []byte("first moved")},
			{ID: second.ID, NaturalKey: []byte("watch")},
			{ID: third.ID, NaturalKey: []byte("first moved")},
		})
		require.NoError(t, err)
		require.Equal(t, wantRemoved, removed)

		require.Equal(t, wantMoved, st.mustGet(ctx, t, st.user.ID, first.ID))
		require.Equal(t, lyonRoute(), st.mustGetRoute(ctx, t, st.user.ID, first.ID))
		require.Equal(t, []int64{watch.ID, first.ID}, workoutIDs(st.mustListAll(ctx, t, st.user.ID)))

		_, err = st.store.Workouts().GetRoute(ctx, st.user.ID, second.ID)
		require.ErrorIs(t, err, store.ErrNotFound)
	})

	// Given a target that the user does not have, an empty key, or a workout that is not of the
	// source moved from, of the user or of another user, then MoveSource refuses the call and writes
	// nothing of it.
	t.Run("MoveSourceRefusesUnknownTargetsAndWorkouts", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		onPhone := st.run("phone", workoutsTime)
		onPhone.SourceID = st.phone.ID
		phone := st.mustUpsert(ctx, t, st.user.ID, onPhone)
		watch := st.mustUpsert(ctx, t, st.user.ID, st.run("watch", workoutsTime.Add(time.Hour)))
		foreign := st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("foreign", workoutsTime))
		before := st.mustListAll(ctx, t, st.user.ID)

		valid := store.Move{ID: phone.ID, NaturalKey: []byte("moved")}

		for _, tc := range []struct {
			name   string
			target int64
			moves  []store.Move
			want   error
		}{
			{"TargetOfAnotherUser", st.foreign.ID, []store.Move{valid}, store.ErrInvalid},
			{"UnknownTarget", st.foreign.ID + 1000, []store.Move{valid}, store.ErrInvalid},
			{"EmptyKey", st.source.ID, []store.Move{valid, {ID: phone.ID}}, store.ErrInvalid},
			{"WorkoutOfAnotherSource", st.source.ID, []store.Move{valid, {ID: watch.ID, NaturalKey: []byte("w")}}, store.ErrNotFound},
			{"WorkoutOfAnotherUser", st.source.ID, []store.Move{valid, {ID: foreign.ID, NaturalKey: []byte("f")}}, store.ErrNotFound},
		} {
			t.Run(tc.name, func(t *testing.T) {
				_, err := st.store.Workouts().MoveSource(ctx, st.user.ID, st.phone.ID, tc.target, tc.moves)
				require.ErrorIs(t, err, tc.want)
			})
		}

		require.Equal(t, before, st.mustListAll(ctx, t, st.user.ID))
	})
}

// scopeWorkouts stores, for the user of st, runs of the watch keyed a, b and c an hour apart from
// workoutsTime, a with a route, a run of the phone keyed d at the time of b, and a run with a route
// of the other user, and returns the workouts of the user by key, as stored.
func (st workoutsTest) scopeWorkouts(ctx context.Context, t *testing.T) map[string]store.Workout {
	t.Helper()

	onPhone := st.run("d", workoutsTime.Add(time.Hour))
	onPhone.SourceID = st.phone.ID

	byKey := map[string]store.Workout{}

	for _, workout := range []store.NewWorkout{
		st.run("a", workoutsTime),
		st.run("b", workoutsTime.Add(time.Hour)),
		st.run("c", workoutsTime.Add(2*time.Hour)),
		onPhone,
	} {
		stored := st.mustUpsert(ctx, t, st.user.ID, workout)
		byKey[string(workout.NaturalKey)] = st.mustGet(ctx, t, st.user.ID, stored.ID)
	}

	st.mustSetRoute(ctx, t, st.user.ID, byKey["a"].ID, lyonRoute())

	foreign := st.mustUpsert(ctx, t, st.other.ID, st.foreignRun("a", workoutsTime))
	st.mustSetRoute(ctx, t, st.other.ID, foreign.ID, parisRoute())

	return byKey
}

// mustWorkoutKeys returns the natural keys of every workout of userID, sorted.
func (st workoutsTest) mustWorkoutKeys(ctx context.Context, t *testing.T, userID int64) []string {
	t.Helper()

	keys := []string{}
	for _, workout := range st.mustListAll(ctx, t, userID) {
		keys = append(keys, string(workout.NaturalKey))
	}

	slices.Sort(keys)

	return keys
}

// runWorkoutsDeleteByScope runs the cases of the workouts that a deletion of a scope removes (FR-1
// and FR-7 of Deletion and block rules).
func runWorkoutsDeleteByScope(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	hour := func(n int) time.Time { return workoutsTime.Add(time.Duration(n) * time.Hour) }

	// Given workouts of two sources of a user, one with a route, and a workout with a route of
	// another user, when DeleteByScope runs for a source with a limit of two until a call removes
	// fewer, each call after the cursor that the previous one returned, then each call removes at
	// most two workouts of the source whose start is in the range,
	// with their routes, and returns them as they were, sorted by id: a workout that starts at From
	// is removed, and one that starts at To stays. The other source and the other user keep theirs.
	for _, tc := range []struct {
		name  string
		scope func(st workoutsTest) store.Scope
		want  []string
	}{
		{"Source", func(st workoutsTest) store.Scope { return store.Scope{SourceID: st.source.ID} }, []string{"a", "b", "c"}},
		{"SourceInARange", func(st workoutsTest) store.Scope {
			return store.Scope{SourceID: st.source.ID, From: hour(1), To: hour(2)}
		}, []string{"b"}},
		{"SourceUntil", func(st workoutsTest) store.Scope {
			return store.Scope{SourceID: st.source.ID, To: hour(1)}
		}, []string{"a"}},
	} {
		t.Run("DeleteByScopeRemovesTheWorkoutsOfThe"+tc.name+"InBatches", func(t *testing.T) {
			t.Parallel()

			st := newWorkoutsTest(t, newStore)
			ctx := t.Context()

			byKey := st.scopeWorkouts(ctx, t)
			all := st.mustWorkoutKeys(ctx, t, st.user.ID)

			var (
				removed []string
				after   store.ScopeCursor
			)

			for {
				got, next, err := st.store.Workouts().DeleteByScope(ctx, st.user.ID, tc.scope(st), after, 2)
				require.NoError(t, err)

				after = next
				require.LessOrEqual(t, len(got), 2)
				require.True(t, slices.IsSortedFunc(got, func(a, b store.Workout) int { return cmp.Compare(a.ID, b.ID) }))

				for _, workout := range got {
					require.Equal(t, byKey[string(workout.NaturalKey)], workout)
					removed = append(removed, string(workout.NaturalKey))
				}

				if len(got) < 2 {
					break
				}
			}

			require.ElementsMatch(t, tc.want, removed)

			left := slices.DeleteFunc(slices.Clone(all), func(key string) bool { return slices.Contains(tc.want, key) })
			require.Equal(t, left, st.mustWorkoutKeys(ctx, t, st.user.ID))

			_, err := st.store.Workouts().GetRoute(ctx, st.user.ID, byKey["a"].ID)
			if slices.Contains(tc.want, "a") {
				require.ErrorIs(t, err, store.ErrNotFound, "the route goes with its workout")
			} else {
				require.NoError(t, err)
			}

			foreign := st.mustListAll(ctx, t, st.other.ID)
			require.Len(t, foreign, 1)
			require.Equal(t, parisRoute(), st.mustGetRoute(ctx, t, st.other.ID, foreign[0].ID))
		})
	}

	// Given workouts of two sources of a user, when DeleteByScope runs for a source after a cursor,
	// then it removes only the workouts of the scope after it, by id, and returns the cursor of the
	// last workout it removed, or the cursor it was given when it removes none.
	t.Run("DeleteByScopeRemovesTheWorkoutsAfterTheCursor", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		byKey := st.scopeWorkouts(ctx, t)
		errRollback := errors.New("roll back")

		cursorOf := func(key string) store.ScopeCursor { return store.ScopeCursor{ID: byKey[key].ID} }

		for _, tc := range []struct {
			name    string
			scope   store.Scope
			after   store.ScopeCursor
			want    []string
			wantEnd store.ScopeCursor
		}{
			{"SourceAfterA", store.Scope{SourceID: st.source.ID}, cursorOf("a"), []string{"b", "c"}, cursorOf("c")},
			{"SourceInARangeAfterA", store.Scope{SourceID: st.source.ID, From: hour(1), To: hour(2)}, cursorOf("a"), []string{"b"}, cursorOf("b")},
			{"SourceInARangeAfterB", store.Scope{SourceID: st.source.ID, From: hour(1), To: hour(2)}, cursorOf("b"), nil, cursorOf("b")},
		} {
			t.Run(tc.name, func(t *testing.T) {
				t.Parallel()

				var (
					got []store.Workout
					end store.ScopeCursor
				)

				// Each case rolls back, so that each case finds every workout.
				err := st.store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
					var err error

					got, end, err = tx.Workouts().DeleteByScope(ctx, st.user.ID, tc.scope, tc.after, 10)
					if err != nil {
						return err
					}

					return errRollback
				})
				require.ErrorIs(t, err, errRollback)

				keys := []string{}
				for _, workout := range got {
					keys = append(keys, string(workout.NaturalKey))
				}

				require.ElementsMatch(t, tc.want, keys)
				require.Equal(t, tc.wantEnd, end)
			})
		}
	})

	// Given workouts of a user, when DeleteByScope runs for a scope with a type, which no workout
	// has, a source that does not exist, a source of another user, or a range without workouts, then
	// it returns no workout and removes nothing.
	t.Run("DeleteByScopeOfAScopeThatMatchesNoWorkoutRemovesNothing", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		st.scopeWorkouts(ctx, t)
		all := st.mustWorkoutKeys(ctx, t, st.user.ID)

		heart, err := st.store.MetricTypes().EnsureUncurated(ctx, "HKQuantityTypeIdentifierHeartRate", catalog.KindQuantity, "count/min")
		require.NoError(t, err)

		for _, scope := range []store.Scope{
			{SourceID: st.source.ID, TypeID: heart.ID},
			{TypeID: heart.ID},
			{SourceID: st.foreign.ID + 1000},
			{SourceID: st.foreign.ID},
			{SourceID: st.source.ID, From: hour(3)},
		} {
			got, _, err := st.store.Workouts().DeleteByScope(ctx, st.user.ID, scope, store.ScopeCursor{}, 10)
			require.NoError(t, err)
			require.Empty(t, got, "scope %+v", scope)
		}

		require.Equal(t, all, st.mustWorkoutKeys(ctx, t, st.user.ID))
	})

	// Given a limit below 1, a scope without source and type, or a To that is not after From, then
	// DeleteByScope returns ErrInvalid and removes nothing.
	t.Run("DeleteByScopeRefusesAnInvalidScope", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		st.scopeWorkouts(ctx, t)
		all := st.mustWorkoutKeys(ctx, t, st.user.ID)

		for _, tc := range []struct {
			name  string
			scope store.Scope
			limit int
		}{
			{"LimitBelowOne", store.Scope{SourceID: st.source.ID}, 0},
			{"NoSourceAndType", store.Scope{From: hour(0), To: hour(3)}, 10},
			{"EmptyRange", store.Scope{SourceID: st.source.ID, From: hour(1), To: hour(1)}, 10},
			{"ToBeforeFrom", store.Scope{SourceID: st.source.ID, From: hour(2), To: hour(1)}, 10},
		} {
			_, _, err := st.store.Workouts().DeleteByScope(ctx, st.user.ID, tc.scope, store.ScopeCursor{}, tc.limit)
			require.ErrorIs(t, err, store.ErrInvalid, tc.name)
		}

		require.Equal(t, all, st.mustWorkoutKeys(ctx, t, st.user.ID))
	})
}

// workoutsExtent returns the extent of the workouts of byKey of keys: their number, the first start
// and the last end, or the zero extent for no key.
func workoutsExtent(byKey map[string]store.Workout, keys ...string) store.Extent {
	var extent store.Extent

	for _, key := range keys {
		workout := byKey[key]

		if extent.Count == 0 || workout.Start.Before(extent.Start) {
			extent.Start = workout.Start
		}

		if extent.Count == 0 || workout.End.After(extent.End) {
			extent.End = workout.End
		}

		extent.Count++
	}

	return extent
}

// mustForeignWorkoutID returns the id of the workout of the other user of st that scopeWorkouts
// stores.
func (st workoutsTest) mustForeignWorkoutID(ctx context.Context, t *testing.T) int64 {
	t.Helper()

	foreign := st.mustListAll(ctx, t, st.other.ID)
	require.Len(t, foreign, 1)

	return foreign[0].ID
}

// runWorkoutsDeleteByIDs runs the cases of the workouts that a deletion of records removes (FR-1 of
// Deletion and block rules).
func runWorkoutsDeleteByIDs(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given workouts of a user, one with a route, and a workout with a route of another user, when
	// DeleteByIDs runs with ids of the user, one listed twice, the id of the workout of the other
	// user and an id of no workout, then it removes the workouts of the user among the ids with their
	// routes and returns them once each as they were, sorted by id, skipping the other ids. The other
	// user keeps their workout and its route. A second call removes nothing.
	t.Run("DeleteByIDsRemovesTheWorkoutsOfTheUserAmongTheIDsWithTheirRoutes", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		byKey := st.scopeWorkouts(ctx, t)
		foreign := st.mustForeignWorkoutID(ctx, t)
		ids := []int64{byKey["d"].ID, byKey["a"].ID, byKey["d"].ID, foreign, byKey["d"].ID + 1000}

		got, err := st.store.Workouts().DeleteByIDs(ctx, st.user.ID, ids)
		require.NoError(t, err)
		require.Equal(t, []store.Workout{byKey["a"], byKey["d"]}, got)

		require.Equal(t, []string{"b", "c"}, st.mustWorkoutKeys(ctx, t, st.user.ID))

		_, err = st.store.Workouts().GetRoute(ctx, st.user.ID, byKey["a"].ID)
		require.ErrorIs(t, err, store.ErrNotFound, "the route goes with its workout")
		require.Equal(t, parisRoute(), st.mustGetRoute(ctx, t, st.other.ID, foreign))

		got, err = st.store.Workouts().DeleteByIDs(ctx, st.user.ID, ids)
		require.NoError(t, err)
		require.Empty(t, got)

		got, err = st.store.Workouts().DeleteByIDs(ctx, st.user.ID, nil)
		require.NoError(t, err)
		require.Empty(t, got)
	})

	// Given more ids than one query binds, an id of the user listed first and last among ids of no
	// workout, when DeleteByIDs runs, then it removes the workout once and returns it once.
	t.Run("DeleteByIDsOfManyIDsRemovesEachWorkoutOnce", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		byKey := st.scopeWorkouts(ctx, t)

		got, err := st.store.Workouts().DeleteByIDs(ctx, st.user.ID, manyIDs(byKey["b"].ID, byKey["d"].ID+1000))
		require.NoError(t, err)
		require.Equal(t, []store.Workout{byKey["b"]}, got)
	})
}

// runWorkoutsExtent runs the cases of what a deletion would remove of the workouts, which its
// preview shows (FR-2 of Deletion and block rules).
func runWorkoutsExtent(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	hour := func(n int) time.Time { return workoutsTime.Add(time.Duration(n) * time.Hour) }

	// Given workouts of a user, one starting first and ending last, and a workout of another user,
	// when ExtentOfIDs runs with ids of the user, one listed twice, the id of the workout of the
	// other user and an id of no workout, then it counts the workouts of the user among the ids once
	// each, with the first start and the last end, and removes nothing. Without a workout, it is the
	// zero extent.
	t.Run("ExtentOfIDsCountsTheWorkoutsOfTheUserAmongTheIDs", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		byKey := st.scopeWorkouts(ctx, t)

		long := st.run("long", hour(-1))
		long.End = hour(5)
		stored := st.mustUpsert(ctx, t, st.user.ID, long)
		byKey["long"] = st.mustGet(ctx, t, st.user.ID, stored.ID)

		all := st.mustWorkoutKeys(ctx, t, st.user.ID)
		foreign := st.mustForeignWorkoutID(ctx, t)

		for _, tc := range []struct {
			name string
			ids  []int64
			want store.Extent
		}{
			{"Some", []int64{byKey["c"].ID, byKey["b"].ID, byKey["c"].ID, foreign, byKey["long"].ID + 1000}, workoutsExtent(byKey, "b", "c")},
			{"FirstStartAndLastEnd", []int64{byKey["c"].ID, byKey["long"].ID}, workoutsExtent(byKey, "c", "long")},
			{"Many", manyIDs(byKey["d"].ID, byKey["long"].ID+1000), workoutsExtent(byKey, "d")},
			{"None", []int64{foreign, byKey["long"].ID + 1000}, store.Extent{}},
			{"Empty", nil, store.Extent{}},
		} {
			got, err := st.store.Workouts().ExtentOfIDs(ctx, st.user.ID, tc.ids)
			require.NoError(t, err, tc.name)
			require.Equal(t, tc.want, got, tc.name)
		}

		require.True(t, byKey["long"].End.After(byKey["c"].End), "the long run ends last")
		require.Equal(t, all, st.mustWorkoutKeys(ctx, t, st.user.ID))
	})

	// Given workouts of two sources of a user and a workout of another user, when ExtentOfScope runs,
	// then it counts the workouts that the scope matches, those that DeleteByScope removes, with the
	// first start and the last end, and removes nothing. A scope with a type, which no workout has,
	// and a scope that matches nothing give the zero extent.
	t.Run("ExtentOfScopeCountsTheWorkoutsThatTheScopeMatches", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)
		ctx := t.Context()

		byKey := st.scopeWorkouts(ctx, t)
		all := st.mustWorkoutKeys(ctx, t, st.user.ID)

		heart, err := st.store.MetricTypes().EnsureUncurated(ctx, "HKQuantityTypeIdentifierHeartRate", catalog.KindQuantity, "count/min")
		require.NoError(t, err)

		for _, tc := range []struct {
			name  string
			scope store.Scope
			want  store.Extent
		}{
			{"Source", store.Scope{SourceID: st.source.ID}, workoutsExtent(byKey, "a", "b", "c")},
			{"SourceInARange", store.Scope{SourceID: st.source.ID, From: hour(1), To: hour(2)}, workoutsExtent(byKey, "b")},
			{"SourceFrom", store.Scope{SourceID: st.source.ID, From: hour(1)}, workoutsExtent(byKey, "b", "c")},
			{"SourceAndType", store.Scope{SourceID: st.source.ID, TypeID: heart.ID}, store.Extent{}},
			{"Type", store.Scope{TypeID: heart.ID}, store.Extent{}},
			{"Nothing", store.Scope{SourceID: st.source.ID, From: hour(3)}, store.Extent{}},
			{"SourceOfAnotherUser", store.Scope{SourceID: st.foreign.ID}, store.Extent{}},
		} {
			got, err := st.store.Workouts().ExtentOfScope(ctx, st.user.ID, tc.scope)
			require.NoError(t, err, tc.name)
			require.Equal(t, tc.want, got, tc.name)
		}

		require.Equal(t, all, st.mustWorkoutKeys(ctx, t, st.user.ID))
	})

	// Given a scope without source and type, or a To that is not after From, then ExtentOfScope
	// returns ErrInvalid.
	t.Run("ExtentOfScopeRefusesAnInvalidScope", func(t *testing.T) {
		t.Parallel()

		st := newWorkoutsTest(t, newStore)

		for _, scope := range []store.Scope{
			{From: hour(0), To: hour(3)},
			{SourceID: st.source.ID, From: hour(1), To: hour(1)},
			{SourceID: st.source.ID, From: hour(2), To: hour(1)},
		} {
			_, err := st.store.Workouts().ExtentOfScope(t.Context(), st.user.ID, scope)
			require.ErrorIs(t, err, store.ErrInvalid, "scope %+v", scope)
		}
	})
}
