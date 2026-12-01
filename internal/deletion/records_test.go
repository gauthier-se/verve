package deletion_test

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/aggregate"
	"github.com/gauthier-se/verve/internal/deletion"
	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/store"
)

// sampleID returns the id of the sample of user whose natural key is key.
func (e *deletionEnv) sampleID(t *testing.T, user store.User, key string) int64 {
	t.Helper()

	for _, typ := range []store.MetricType{e.weight, e.steps} {
		samples, err := e.store.Samples().List(t.Context(), user.ID, store.SamplesQuery{
			TypeID: typ.ID, From: day(-400), To: day(400), Limit: 5000,
		})
		require.NoError(t, err)

		for _, s := range samples {
			if string(s.NaturalKey) == key {
				return s.ID
			}
		}
	}

	require.Failf(t, "no sample", "key %q", key)

	return 0
}

// rules returns the block rules of the user: those of the source, type and source and type levels,
// and the record rules of keys, sorted by id.
func (e *deletionEnv) rules(t *testing.T, keys ...string) []store.BlockRule {
	t.Helper()

	natural := make([][]byte, 0, len(keys))
	for _, key := range keys {
		natural = append(natural, []byte(key))
	}

	rules, err := e.store.BlockRules().ListForBatch(t.Context(), e.user.ID, natural)
	require.NoError(t, err)

	return rules
}

// withoutIDs returns rules without their ids, which the store chooses.
func withoutIDs(rules []store.BlockRule) []store.BlockRule {
	out := make([]store.BlockRule, 0, len(rules))

	for _, rule := range rules {
		rule.ID = 0
		out = append(out, rule)
	}

	return out
}

// mustDelete deletes target of the user with block, and returns what it counted.
func (e *deletionEnv) mustDelete(t *testing.T, target deletion.Target, block bool) deletion.Counts {
	t.Helper()

	counts, err := e.deleter().Delete(t.Context(), e.user.ID, target, block)
	require.NoError(t, err)

	return counts
}

// queuedDeletions returns the payloads of the data.delete jobs of the user that did not run yet.
func (e *deletionEnv) queuedDeletions(t *testing.T) []deletion.Payload {
	t.Helper()

	list, err := e.store.Jobs().ActiveJobs(t.Context(), ingest.SerialKey(e.user.ID))
	require.NoError(t, err)

	payloads := []deletion.Payload{}

	for _, job := range list {
		if job.Kind != deletion.KindDelete {
			continue
		}

		require.Equal(t, e.user.ID, job.UserID)

		var payload deletion.Payload
		require.NoError(t, json.Unmarshal(job.Payload, &payload))

		payloads = append(payloads, payload)
	}

	return payloads
}

// Given samples and workouts of the user, when a deletion sends ids of the user, one listed twice,
// an id of another user and an unknown id, then it removes the samples and the workouts in the
// request, a workout with its route, and counts what it removed, each record once, skipping the
// other ids. The same deletion again removes nothing and counts nothing.
func TestDelete_RecordsRemovesTheSamplesAndWorkoutsOfTheUserInTheRequest(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	appRun := env.seed(t)

	weight := env.sampleID(t, env.user, "weight app 1")
	steps := env.sampleID(t, env.user, "steps app")
	foreign := env.sampleID(t, env.other, "weight app 1")

	target := deletion.Target{
		SampleIDs:  []int64{weight, steps, weight, foreign, foreign + 1000},
		WorkoutIDs: []int64{appRun, appRun + 1000},
	}

	require.Equal(t, deletion.Counts{Samples: 2, Workouts: 1}, env.mustDelete(t, target, false))

	require.Equal(t, []string{"weight app 2", "weight watch"}, env.sampleKeys(t, env.user))
	require.Equal(t, []string{"run watch"}, env.workoutKeys(t, env.user))
	require.Equal(t, []string{"weight app 1"}, env.sampleKeys(t, env.other))
	require.Empty(t, env.queuedDeletions(t), "records are removed in the request")

	_, err := env.store.Workouts().GetRoute(t.Context(), env.user.ID, appRun)
	require.ErrorIs(t, err, store.ErrNotFound, "the route goes with its workout")

	require.Equal(t, deletion.Counts{}, env.mustDelete(t, target, false))
}

// Given a deletion of records with block, then each removed record has a record rule of origin
// deletion, with its natural key and the fields of its key copied from the removed row. Without
// block, no rule is created.
func TestDelete_RecordsWithBlockCreatesARecordRuleForEachRemovedRecord(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	appRun := env.seed(t)

	target := deletion.Target{
		SampleIDs:  []int64{env.sampleID(t, env.user, "weight app 1")},
		WorkoutIDs: []int64{appRun},
	}

	require.Equal(t, deletion.Counts{Samples: 1, Workouts: 1}, env.mustDelete(t, target, true))

	require.Equal(t, []store.BlockRule{
		{
			UserID:   env.user.ID,
			Level:    store.BlockRecord,
			SourceID: env.app.ID,
			TypeID:   env.weight.ID,
			Origin:   store.BlockDeletion,
			Record: &store.BlockedRecord{
				Kind:       store.RecordSample,
				NaturalKey: []byte("weight app 1"),
				Start:      day(1),
				End:        day(1).Add(time.Minute),
				Value:      72.5,
				Origin:     store.OriginXML,
			},
			CreatedAt: day(10),
		},
		{
			UserID:   env.user.ID,
			Level:    store.BlockRecord,
			SourceID: env.app.ID,
			Origin:   store.BlockDeletion,
			Record: &store.BlockedRecord{
				Kind:       store.RecordWorkout,
				NaturalKey: []byte("run app"),
				Activity:   "running",
				Start:      day(1),
				End:        day(1).Add(30 * time.Minute),
				Origin:     store.OriginXML,
			},
			CreatedAt: day(10),
		},
	}, withoutIDs(env.rules(t, "weight app 1", "run app")))

	env.mustDelete(t, deletion.Target{SampleIDs: []int64{env.sampleID(t, env.user, "weight app 2")}}, false)

	require.Len(t, env.rules(t, "weight app 1", "weight app 2", "run app"), 2, "a deletion without block creates no rule")
}

// Given a scope, when it is deleted with block, then the request creates the rule of its level with
// its time range, of origin deletion, queues data.delete with the scope, removes nothing yet, and
// counts what the scope matched. Once the job ran, the data of the scope is gone.
func TestDelete_ScopeCreatesTheRuleOfItsLevelAndQueuesTheJob(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		scope func(env *deletionEnv) store.Scope
		level store.BlockLevel
		want  deletion.Counts
		left  []string
		runs  []string
	}{
		{
			name: "SourceAndType",
			scope: func(env *deletionEnv) store.Scope {
				return store.Scope{SourceID: env.app.ID, TypeID: env.weight.ID, From: day(2)}
			},
			level: store.BlockSourceAndType,
			want:  deletion.Counts{Samples: 1},
			left:  []string{"steps app", "weight app 1", "weight watch"},
			runs:  []string{"run app", "run watch"},
		},
		{
			name:  "Type",
			scope: func(env *deletionEnv) store.Scope { return store.Scope{TypeID: env.weight.ID, To: day(2)} },
			level: store.BlockType,
			want:  deletion.Counts{Samples: 2},
			left:  []string{"steps app", "weight app 2"},
			runs:  []string{"run app", "run watch"},
		},
		{
			name:  "Source",
			scope: func(env *deletionEnv) store.Scope { return store.Scope{SourceID: env.app.ID} },
			level: store.BlockSource,
			want:  deletion.Counts{Samples: 3, Workouts: 1},
			left:  []string{"weight watch"},
			runs:  []string{"run watch"},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			env := newDeletionEnv(t)
			env.seed(t)

			scope := tc.scope(env)
			before := env.sampleKeys(t, env.user)

			require.Equal(t, tc.want, env.mustDelete(t, deletion.Target{Scope: scope}, true))

			require.Equal(t, []store.BlockRule{{
				UserID:    env.user.ID,
				Level:     tc.level,
				SourceID:  scope.SourceID,
				TypeID:    scope.TypeID,
				From:      scope.From,
				To:        scope.To,
				Origin:    store.BlockDeletion,
				CreatedAt: day(10),
			}}, withoutIDs(env.rules(t)), "the rule blocks the next batches of an import that runs meanwhile")
			require.Equal(t, []deletion.Payload{{SourceID: scope.SourceID, TypeID: scope.TypeID, From: scope.From, To: scope.To}},
				env.queuedDeletions(t))
			require.Equal(t, before, env.sampleKeys(t, env.user), "the job removes the data of the scope")

			env.runJobs(t)

			require.Equal(t, tc.left, env.sampleKeys(t, env.user))
			require.Equal(t, tc.runs, env.workoutKeys(t, env.user))
		})
	}
}

// Given a deletion of a scope without block, then no rule is created and the job is queued.
func TestDelete_ScopeWithoutBlockCreatesNoRule(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	env.seed(t)

	scope := store.Scope{SourceID: env.app.ID, TypeID: env.weight.ID}

	require.Equal(t, deletion.Counts{Samples: 2}, env.mustDelete(t, deletion.Target{Scope: scope}, false))
	require.Empty(t, env.rules(t))
	require.Equal(t, []deletion.Payload{{SourceID: env.app.ID, TypeID: env.weight.ID}}, env.queuedDeletions(t))
}

// failingQueue refuses every job.
type failingQueue struct{}

var errQueueRefused = errors.New("queue refused")

func (failingQueue) Enqueue(context.Context, store.Repositories, store.NewJob) (store.Job, error) {
	return store.Job{}, errQueueRefused
}

// Given a scope whose job cannot be queued, then the deletion fails and its rule is not created: the
// rule and the job are written in one transaction.
func TestDelete_ScopeCreatesItsRuleAndQueuesItsJobInOneTransaction(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	env.seed(t)

	deleter := deletion.NewDeleter(deletion.Config{Store: env.store, Queue: failingQueue{}})

	_, err := deleter.Delete(t.Context(), env.user.ID, deletion.Target{Scope: store.Scope{TypeID: env.weight.ID}}, true)
	require.ErrorIs(t, err, errQueueRefused)
	require.Empty(t, env.rules(t))
}

// Given a rule equal to one the user already has, by natural key for a record rule and by level,
// source, type and time range otherwise, when a deletion would create it, then no second rule is
// created, whatever the origin of the first one.
func TestDelete_RuleEqualToOneTheUserHasIsNotCreatedAgain(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	ctx := t.Context()
	env.seed(t)

	env.mustDelete(t, deletion.Target{SampleIDs: []int64{env.sampleID(t, env.user, "weight app 1")}}, true)

	// The same weigh-in, stored again, is deleted again.
	env.mustUpsertSamples(t, env.user, env.sample(env.app, env.weight, "weight app 1", day(1)))
	env.mustDelete(t, deletion.Target{SampleIDs: []int64{env.sampleID(t, env.user, "weight app 1")}}, true)

	require.Len(t, env.rules(t, "weight app 1"), 1)

	manual, err := env.store.BlockRules().Create(ctx, store.BlockRule{
		UserID: env.user.ID, Level: store.BlockType, TypeID: env.steps.ID, Origin: store.BlockManual,
	})
	require.NoError(t, err)

	scope := store.Scope{SourceID: env.app.ID, TypeID: env.weight.ID, From: day(0), To: day(5)}
	env.mustDelete(t, deletion.Target{Scope: scope}, true)
	env.mustDelete(t, deletion.Target{Scope: scope}, true)
	env.mustDelete(t, deletion.Target{Scope: store.Scope{TypeID: env.steps.ID}}, true)

	rules := env.rules(t, "weight app 1")
	require.Len(t, rules, 3)
	require.Equal(t, store.BlockRecord, rules[0].Level)
	require.Equal(t, manual, rules[1])
	require.Equal(t, store.BlockSourceAndType, rules[2].Level)
}

// Given removed samples, then the request updates sample_stats and source_stats and records their
// dirty ranges, so that once aggregate.recompute ran the series no longer counts them.
func TestDelete_RecordsUpdatesTheStatsAndTheAggregates(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	ctx := t.Context()

	weighIn := func(source store.Source, key string, at time.Time, kg float64) store.NewSample {
		sample := env.sample(source, env.weight, key, at)
		sample.End, sample.Value = at, kg

		return sample
	}

	env.mustUpsertSamples(t, env.user,
		weighIn(env.app, "weight app 1", day(1), 150),
		weighIn(env.watch, "weight watch", day(1).Add(time.Hour), 70),
		weighIn(env.app, "weight app 2", day(2), 71),
	)

	require.NoError(t, env.store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		return aggregate.NewRecorder(nil).RecomputeTypes(ctx, tx, env.user.ID, env.weight.ID)
	}))
	env.runJobs(t)

	env.mustDelete(t, deletion.Target{SampleIDs: []int64{env.sampleID(t, env.user, "weight app 1")}}, true)

	stats, err := env.store.Samples().Stats(ctx, env.user.ID)
	require.NoError(t, err)
	require.Equal(t, []store.SampleStats{
		{TypeID: env.weight.ID, FirstAt: day(1).Add(time.Hour), LastAt: day(2), Count: 2},
	}, stats)

	counts, err := env.store.Sources().SampleCounts(ctx, env.user.ID)
	require.NoError(t, err)
	require.Equal(t, map[int64]int64{env.app.ID: 1, env.watch.ID: 1}, counts)

	env.runJobs(t)

	rows, err := env.store.Aggregates().ListDaily(ctx, env.user.ID, env.weight.ID, day(-10), day(10))
	require.NoError(t, err)

	daily := map[time.Time]float64{}
	for _, row := range rows {
		daily[row.Start] = row.Sum / float64(row.Count)
	}

	midnight := func(n int) time.Time { return day(n).Truncate(24 * time.Hour) }
	require.Equal(t, map[time.Time]float64{midnight(1): 70, midnight(2): 71}, daily, "the series no longer counts the weigh-in")
}

// Given a removed workout that was kept in a duplicate group, when it is deleted by id, then the next
// one of the group becomes kept.
func TestDelete_RecordsRemovedKeptWorkoutMakesTheNextOneKept(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	ctx := t.Context()

	watchRun := env.mustUpsertWorkout(t, env.user, env.workout(env.watch, "run watch", day(1)), false)
	appRun := env.mustUpsertWorkout(t, env.user, env.workout(env.app, "run app", day(1)), false)
	env.evaluateDuplicates(t, watchRun, appRun)

	env.mustDelete(t, deletion.Target{WorkoutIDs: []int64{watchRun}}, false)

	got, err := env.store.Workouts().Get(ctx, env.user.ID, appRun)
	require.NoError(t, err)
	require.Zero(t, got.DuplicateOf, "the run of the app is kept")
}

// Given a scope whose source the user does not have, or that a merge in progress holds as target or
// merged, when it is deleted, then it fails with store.ErrNotFound or ingest.ErrMergeInProgress, and
// nothing changes.
func TestDelete_ScopeRefusesAnUnknownSourceAndASourceInAMerge(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	ctx := t.Context()
	env.seed(t)

	scale := env.resolve(t, env.user, store.SourceInfo{Name: "Old scale", DeviceModel: "Scale"}, store.SourceScale)
	require.NoError(t, env.store.Sources().StartMerge(ctx, env.user.ID, env.watch.ID, []int64{scale.ID}))

	for _, tc := range []struct {
		name  string
		scope store.Scope
		want  error
	}{
		{"SourceOfAnotherUser", store.Scope{SourceID: env.otherApp.ID}, store.ErrNotFound},
		{"UnknownSource", store.Scope{SourceID: env.otherApp.ID + 1000, TypeID: env.weight.ID}, store.ErrNotFound},
		{"MergeTarget", store.Scope{SourceID: env.watch.ID}, ingest.ErrMergeInProgress},
		{"Merged", store.Scope{SourceID: scale.ID, TypeID: env.weight.ID}, ingest.ErrMergeInProgress},
	} {
		_, err := env.deleter().Delete(ctx, env.user.ID, deletion.Target{Scope: tc.scope}, true)
		require.ErrorIs(t, err, tc.want, tc.name)
	}

	require.Empty(t, env.rules(t))
	require.Empty(t, env.queuedDeletions(t))
	require.Equal(t, []string{"steps app", "weight app 1", "weight app 2", "weight watch"}, env.sampleKeys(t, env.user))
}

// Given a target with ids and a scope, or neither, more than 5,000 ids, or a scope that is not
// valid, when it is deleted, then it fails with store.ErrInvalid and nothing changes.
func TestDelete_RefusesAnInvalidTarget(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	env.seed(t)

	weight := env.sampleID(t, env.user, "weight app 1")

	for _, tc := range []struct {
		name   string
		target deletion.Target
	}{
		{"Neither", deletion.Target{}},
		{"Both", deletion.Target{SampleIDs: []int64{weight}, Scope: store.Scope{TypeID: env.weight.ID}}},
		{"TooManyIDs", deletion.Target{SampleIDs: distinctIDs(weight, 4001), WorkoutIDs: distinctIDs(1, 1000)}},
		{"RangeOnly", deletion.Target{Scope: store.Scope{From: day(0), To: day(1)}}},
		{"ToNotAfterFrom", deletion.Target{Scope: store.Scope{TypeID: env.weight.ID, From: day(1), To: day(1)}}},
	} {
		_, err := env.deleter().Delete(t.Context(), env.user.ID, tc.target, true)
		require.ErrorIs(t, err, store.ErrInvalid, tc.name)
	}

	require.Empty(t, env.rules(t))
	require.Equal(t, []string{"steps app", "weight app 1", "weight app 2", "weight watch"}, env.sampleKeys(t, env.user))
}

// distinctIDs returns n ids from first on, each once.
func distinctIDs(first int64, n int) []int64 {
	ids := make([]int64, 0, n)
	for i := range int64(n) {
		ids = append(ids, first+i)
	}

	return ids
}

// Given 5,000 distinct ids, one of them listed again, then the deletion takes them: an id listed
// twice counts once toward the limit, and a sample id and a workout id are different records.
func TestDelete_RecordsCountAnIDListedTwiceOnceTowardTheLimit(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	appRun := env.seed(t)

	weight := env.sampleID(t, env.user, "weight app 1")
	sampleIDs := append(distinctIDs(weight, 4000), weight)
	workoutIDs := append(distinctIDs(appRun, 1000), appRun)

	target := deletion.Target{SampleIDs: sampleIDs, WorkoutIDs: workoutIDs}
	require.True(t, target.Valid())
	require.Equal(t, deletion.Counts{Samples: 4, Workouts: 2}, env.mustDelete(t, target, false))

	target.WorkoutIDs = append(target.WorkoutIDs, appRun+1000)
	require.False(t, target.Valid(), "5,001 distinct ids")
}
