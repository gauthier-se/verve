package storetest

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
)

// blockRulesTime has sub-millisecond digits and a non-UTC zone, so that the suite checks that the
// times of a rule are truncated to the millisecond and returned in UTC.
var blockRulesTime = time.Date(2026, 11, 29, 10, 30, 0, 456_789_123, time.FixedZone("CET", 3600))

// blockRulesUTC is blockRulesTime truncated to the millisecond, in UTC.
var blockRulesUTC = time.Date(2026, 11, 29, 9, 30, 0, 456_000_000, time.UTC)

// The bounds of the time ranges of the suite.
var (
	blockFrom = time.Date(2019, 1, 1, 0, 0, 0, 0, time.UTC)
	blockTo   = time.Date(2022, 1, 1, 0, 0, 0, 0, time.UTC)
)

// blockRulesTest holds a store with two users, a watch and a phone of the user, a watch of the other
// user, and two types, and the clock of the store, at blockRulesTime.
type blockRulesTest struct {
	store   store.Store
	clock   *clock.Fake
	user    store.User
	other   store.User
	watch   store.Source
	phone   store.Source
	foreign store.Source
	weight  store.MetricType
	heart   store.MetricType
}

func newBlockRulesTest(t *testing.T, newStore NewStoreFunc) blockRulesTest {
	t.Helper()

	clk := clock.NewFake(blockRulesTime)
	s := newStore(t, clk)
	ctx := t.Context()
	user := mustCreateUser(ctx, t, s.Users(), newUser("camille", "camille@example.com"))
	other := mustCreateUser(ctx, t, s.Users(), newUser("dominique", "dominique@example.com"))

	weight, err := s.MetricTypes().EnsureUncurated(ctx, "HKQuantityTypeIdentifierBodyMass", catalog.KindQuantity, "kg")
	require.NoError(t, err)

	heart, err := s.MetricTypes().EnsureUncurated(ctx, "HKQuantityTypeIdentifierHeartRate", catalog.KindQuantity, "count/min")
	require.NoError(t, err)

	return blockRulesTest{
		store:   s,
		clock:   clk,
		user:    user,
		other:   other,
		watch:   mustResolve(ctx, t, s.Sources(), user.ID, watchInfo, store.SourceWatch, blockRulesTime),
		phone:   mustResolve(ctx, t, s.Sources(), user.ID, sourceInfo("iPhone de Camille", "iPhone"), store.SourcePhone, blockRulesTime),
		foreign: mustResolve(ctx, t, s.Sources(), other.ID, watchInfo, store.SourceWatch, blockRulesTime),
		weight:  weight,
		heart:   heart,
	}
}

// sourceRule returns a manual rule of the user that blocks the source of sourceID from from to to.
func (bt blockRulesTest) sourceRule(sourceID int64, from, to time.Time) store.BlockRule {
	return store.BlockRule{UserID: bt.user.ID, Level: store.BlockSource, SourceID: sourceID, From: from, To: to, Origin: store.BlockManual}
}

// typeRule returns a manual rule of the user that blocks the type of typeID from from to to.
func (bt blockRulesTest) typeRule(typeID int64, from, to time.Time) store.BlockRule {
	return store.BlockRule{UserID: bt.user.ID, Level: store.BlockType, TypeID: typeID, From: from, To: to, Origin: store.BlockManual}
}

// sourceAndTypeRule returns a manual rule of the user that blocks the type of typeID from the source
// of sourceID, from from to to.
func (bt blockRulesTest) sourceAndTypeRule(sourceID, typeID int64, from, to time.Time) store.BlockRule {
	return store.BlockRule{
		UserID: bt.user.ID, Level: store.BlockSourceAndType, SourceID: sourceID, TypeID: typeID, From: from, To: to,
		Origin: store.BlockManual,
	}
}

// sampleRule returns the rule that a deletion creates for an aberrant weigh-in of the source of
// sourceID, of the natural key key.
func (bt blockRulesTest) sampleRule(key string, sourceID int64) store.BlockRule {
	return store.BlockRule{
		UserID:   bt.user.ID,
		Level:    store.BlockRecord,
		SourceID: sourceID,
		TypeID:   bt.weight.ID,
		Origin:   store.BlockDeletion,
		Record: &store.BlockedRecord{
			Kind:       store.RecordSample,
			NaturalKey: []byte(key),
			Start:      time.Date(2026, 3, 2, 7, 15, 0, 0, time.UTC),
			End:        time.Date(2026, 3, 2, 7, 15, 0, 0, time.UTC),
			Value:      150,
			Origin:     store.OriginXML,
		},
	}
}

// workoutRule returns the rule that a deletion creates for a duplicated run of the source of
// sourceID, of the natural key key.
func (bt blockRulesTest) workoutRule(key string, sourceID int64) store.BlockRule {
	return store.BlockRule{
		UserID:   bt.user.ID,
		Level:    store.BlockRecord,
		SourceID: sourceID,
		Origin:   store.BlockDeletion,
		Record: &store.BlockedRecord{
			Kind:       store.RecordWorkout,
			NaturalKey: []byte(key),
			Activity:   "running",
			Start:      time.Date(2026, 3, 2, 17, 0, 0, 0, time.UTC),
			End:        time.Date(2026, 3, 2, 17, 31, 0, 0, time.UTC),
			UUID:       "9E7D5C3B-1A2F-4E6D-8C0B-2F4A6E8C0D1B",
			Origin:     store.OriginNative,
		},
	}
}

// mustCreateRule creates rule and returns it.
func (bt blockRulesTest) mustCreateRule(ctx context.Context, t *testing.T, rule store.BlockRule) store.BlockRule {
	t.Helper()

	got, err := bt.store.BlockRules().Create(ctx, rule)
	require.NoError(t, err)

	return got
}

// mustCreateTheirRule creates rule as a rule of the other user, and returns it.
func (bt blockRulesTest) mustCreateTheirRule(ctx context.Context, t *testing.T, rule store.BlockRule) store.BlockRule {
	t.Helper()

	rule.UserID = bt.other.ID

	return bt.mustCreateRule(ctx, t, rule)
}

// mustListForBatch returns the rules of userID that a batch of the natural keys keys applies.
func (bt blockRulesTest) mustListForBatch(ctx context.Context, t *testing.T, userID int64, keys ...string) []store.BlockRule {
	t.Helper()

	got, err := bt.store.BlockRules().ListForBatch(ctx, userID, byteKeys(keys...))
	require.NoError(t, err)

	return got
}

// mustListOfSource returns the rules of the source of sourceID of the user.
func (bt blockRulesTest) mustListOfSource(ctx context.Context, t *testing.T, sourceID int64) []store.BlockRule {
	t.Helper()

	got, err := bt.store.BlockRules().ListOfSource(ctx, bt.user.ID, sourceID)
	require.NoError(t, err)

	return got
}

// byteKeys returns keys as natural keys.
func byteKeys(keys ...string) [][]byte {
	out := make([][]byte, 0, len(keys))
	for _, key := range keys {
		out = append(out, []byte(key))
	}

	return out
}

// createdRule returns rule as Create returns it, with the id id: in UTC with millisecond precision,
// nothing blocked yet and created at blockRulesUTC.
func createdRule(rule store.BlockRule, id int64) store.BlockRule {
	rule.ID, rule.Blocked, rule.CreatedAt = id, 0, blockRulesUTC

	return rule
}

// withBlocked returns rule with the blocked count blocked.
func withBlocked(rule store.BlockRule, blocked int64) store.BlockRule {
	rule.Blocked = blocked

	return rule
}

// RunBlockRules runs the BlockRulesRepository contract against the stores returned by newStore.
func RunBlockRules(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	runBlockRulesCreate(t, newStore)
	runBlockRulesFindEqual(t, newStore)
	runBlockRulesBatches(t, newStore)
	runBlockRulesMoveSource(t, newStore)
	runBlockRulesManage(t, newStore)
}

// runBlockRulesCreate runs the cases of Create.
func runBlockRulesCreate(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given a rule of each level, a sample and a workout for the record level, and time ranges bound
	// on one side, the other or both, when they are created, then each gets an id, larger than the
	// previous one, no record blocked and the current time in UTC as its creation time, and a batch
	// reads each as it was created, times in UTC with millisecond precision.
	t.Run("CreateStoresARuleOfEachLevel", func(t *testing.T) {
		t.Parallel()

		bt := newBlockRulesTest(t, newStore)
		ctx := t.Context()

		inParis := time.Date(2019, 1, 1, 1, 0, 0, 123_456_789, time.FixedZone("CET", 3600))
		rules := []store.BlockRule{
			bt.sampleRule("weigh-in", bt.watch.ID),
			bt.workoutRule("run", bt.watch.ID),
			bt.sourceRule(bt.phone.ID, time.Time{}, time.Time{}),
			bt.typeRule(bt.weight.ID, inParis, time.Time{}),
			bt.sourceAndTypeRule(bt.watch.ID, bt.heart.ID, time.Time{}, blockTo),
			bt.sourceAndTypeRule(bt.watch.ID, bt.weight.ID, blockFrom, blockTo),
		}

		want := make([]store.BlockRule, 0, len(rules))

		var last int64

		for _, rule := range rules {
			got := bt.mustCreateRule(ctx, t, rule)
			require.Greater(t, got.ID, last)

			last = got.ID

			if rule.From.Equal(inParis) {
				rule.From = time.Date(2019, 1, 1, 0, 0, 0, 123_000_000, time.UTC)
			}

			require.Equal(t, createdRule(rule, got.ID), got)

			want = append(want, got)
		}

		require.Equal(t, want, bt.mustListForBatch(ctx, t, bt.user.ID, "weigh-in", "run"))
	})

	// Given rules that their level does not allow, or that hold an unknown value, a time range that
	// ends before it starts, a type that does not exist or a source of another user, then Create
	// returns store.ErrInvalid and stores nothing.
	t.Run("CreateRefusesARuleThatItsLevelDoesNotAllow", func(t *testing.T) {
		t.Parallel()

		bt := newBlockRulesTest(t, newStore)
		ctx := t.Context()

		cases := []struct {
			name string
			rule func() store.BlockRule
		}{
			{name: "record without record", rule: func() store.BlockRule {
				rule := bt.sampleRule("weigh-in", bt.watch.ID)
				rule.Record = nil

				return rule
			}},
			{name: "record without natural key", rule: func() store.BlockRule { return bt.sampleRule("", bt.watch.ID) }},
			{name: "record with a time range", rule: func() store.BlockRule {
				rule := bt.sampleRule("weigh-in", bt.watch.ID)
				rule.From = blockFrom

				return rule
			}},
			{name: "record without source", rule: func() store.BlockRule { return bt.sampleRule("weigh-in", 0) }},
			{name: "sample without type", rule: func() store.BlockRule {
				rule := bt.sampleRule("weigh-in", bt.watch.ID)
				rule.TypeID = 0

				return rule
			}},
			{name: "sample with an activity", rule: func() store.BlockRule {
				rule := bt.sampleRule("weigh-in", bt.watch.ID)
				rule.Record.Activity = "running"

				return rule
			}},
			{name: "workout with a type", rule: func() store.BlockRule {
				rule := bt.workoutRule("run", bt.watch.ID)
				rule.TypeID = bt.heart.ID

				return rule
			}},
			{name: "workout without activity", rule: func() store.BlockRule {
				rule := bt.workoutRule("run", bt.watch.ID)
				rule.Record.Activity = ""

				return rule
			}},
			{name: "record end before start", rule: func() store.BlockRule {
				rule := bt.sampleRule("weigh-in", bt.watch.ID)
				rule.Record.End = rule.Record.Start.Add(-time.Second)

				return rule
			}},
			{name: "unknown record kind", rule: func() store.BlockRule {
				rule := bt.sampleRule("weigh-in", bt.watch.ID)
				rule.Record.Kind = "route"

				return rule
			}},
			{name: "unknown record origin", rule: func() store.BlockRule {
				rule := bt.sampleRule("weigh-in", bt.watch.ID)
				rule.Record.Origin = "csv"

				return rule
			}},
			{name: "source without source", rule: func() store.BlockRule { return bt.sourceRule(0, time.Time{}, time.Time{}) }},
			{name: "source with a type", rule: func() store.BlockRule {
				rule := bt.sourceRule(bt.watch.ID, time.Time{}, time.Time{})
				rule.TypeID = bt.heart.ID

				return rule
			}},
			{name: "source with a record", rule: func() store.BlockRule {
				rule := bt.sourceRule(bt.watch.ID, time.Time{}, time.Time{})
				rule.Record = bt.sampleRule("weigh-in", bt.watch.ID).Record

				return rule
			}},
			{name: "type without type", rule: func() store.BlockRule { return bt.typeRule(0, time.Time{}, time.Time{}) }},
			{name: "type with a source", rule: func() store.BlockRule {
				rule := bt.typeRule(bt.heart.ID, time.Time{}, time.Time{})
				rule.SourceID = bt.watch.ID

				return rule
			}},
			{name: "source and type without type", rule: func() store.BlockRule {
				return bt.sourceAndTypeRule(bt.watch.ID, 0, time.Time{}, time.Time{})
			}},
			{name: "source and type without source", rule: func() store.BlockRule {
				return bt.sourceAndTypeRule(0, bt.heart.ID, time.Time{}, time.Time{})
			}},
			{name: "unknown level", rule: func() store.BlockRule {
				rule := bt.typeRule(bt.heart.ID, time.Time{}, time.Time{})
				rule.Level = "device"

				return rule
			}},
			{name: "unknown origin", rule: func() store.BlockRule {
				rule := bt.typeRule(bt.heart.ID, time.Time{}, time.Time{})
				rule.Origin = "import"

				return rule
			}},
			{name: "to before from", rule: func() store.BlockRule { return bt.typeRule(bt.heart.ID, blockTo, blockFrom) }},
			{name: "to at from", rule: func() store.BlockRule { return bt.typeRule(bt.heart.ID, blockFrom, blockFrom) }},
			{name: "type that does not exist", rule: func() store.BlockRule {
				return bt.typeRule(bt.heart.ID+bt.weight.ID, time.Time{}, time.Time{})
			}},
			{name: "source of another user", rule: func() store.BlockRule {
				return bt.sourceRule(bt.foreign.ID, time.Time{}, time.Time{})
			}},
			{name: "record of a source of another user", rule: func() store.BlockRule {
				return bt.sampleRule("weigh-in", bt.foreign.ID)
			}},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				_, err := bt.store.BlockRules().Create(ctx, tc.rule())
				require.ErrorIs(t, err, store.ErrInvalid)
			})
		}

		require.Empty(t, bt.mustListForBatch(ctx, t, bt.user.ID, "weigh-in", "run"))
	})
}

// runBlockRulesFindEqual runs the cases of FindEqual.
func runBlockRulesFindEqual(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given rules of the user, and of another user, then FindEqual finds the rule of the user of the
	// same natural key for a record rule, whatever its other fields, and of the same level, source,
	// type and time range otherwise, the first created when there are two. A rule that differs by one
	// of them, or a rule of another user, is not equal: FindEqual returns store.ErrNotFound.
	t.Run("FindEqualFindsTheRuleOfTheSameTarget", func(t *testing.T) {
		t.Parallel()

		bt := newBlockRulesTest(t, newStore)
		ctx := t.Context()

		weighIn := bt.mustCreateRule(ctx, t, bt.sampleRule("weigh-in", bt.watch.ID))
		run := bt.mustCreateRule(ctx, t, bt.workoutRule("run", bt.watch.ID))
		phone := bt.mustCreateRule(ctx, t, bt.sourceRule(bt.phone.ID, blockFrom, time.Time{}))
		heart := bt.mustCreateRule(ctx, t, bt.typeRule(bt.heart.ID, time.Time{}, time.Time{}))
		watchWeight := bt.mustCreateRule(ctx, t, bt.sourceAndTypeRule(bt.watch.ID, bt.weight.ID, blockFrom, blockTo))
		bt.mustCreateRule(ctx, t, bt.sourceAndTypeRule(bt.watch.ID, bt.weight.ID, blockFrom, blockTo))

		bt.mustCreateTheirRule(ctx, t, bt.sampleRule("weigh-in of dominique", bt.foreign.ID))
		bt.mustCreateTheirRule(ctx, t, bt.typeRule(bt.weight.ID, time.Time{}, time.Time{}))

		sameKey := bt.sampleRule("weigh-in", bt.phone.ID)
		sameKey.Record.Value, sameKey.Origin = 151, store.BlockManual

		for _, tc := range []struct {
			name string
			rule store.BlockRule
			want store.BlockRule
		}{
			{name: "record of the same key", rule: sameKey, want: weighIn},
			{name: "workout of the same key", rule: bt.workoutRule("run", bt.phone.ID), want: run},
			{name: "source", rule: bt.sourceRule(bt.phone.ID, blockFrom, time.Time{}), want: phone},
			{name: "type", rule: bt.typeRule(bt.heart.ID, time.Time{}, time.Time{}), want: heart},
			{name: "source and type, the first", rule: bt.sourceAndTypeRule(bt.watch.ID, bt.weight.ID, blockFrom, blockTo), want: watchWeight},
		} {
			t.Run("equal "+tc.name, func(t *testing.T) {
				got, err := bt.store.BlockRules().FindEqual(ctx, tc.rule)
				require.NoError(t, err)
				require.Equal(t, tc.want, got)
			})
		}

		for _, tc := range []struct {
			name string
			rule store.BlockRule
		}{
			{name: "record of another key", rule: bt.sampleRule("another weigh-in", bt.watch.ID)},
			{name: "source of another range", rule: bt.sourceRule(bt.phone.ID, blockFrom, blockTo)},
			{name: "source without range", rule: bt.sourceRule(bt.phone.ID, time.Time{}, time.Time{})},
			{name: "another source", rule: bt.sourceRule(bt.watch.ID, blockFrom, time.Time{})},
			{name: "type of a range", rule: bt.typeRule(bt.heart.ID, blockFrom, time.Time{})},
			{name: "another type", rule: bt.typeRule(bt.weight.ID, time.Time{}, time.Time{})},
			{name: "source and type of another source", rule: bt.sourceAndTypeRule(bt.phone.ID, bt.weight.ID, blockFrom, blockTo)},
			{name: "source and type of another type", rule: bt.sourceAndTypeRule(bt.watch.ID, bt.heart.ID, blockFrom, blockTo)},
			{name: "source and type of another range", rule: bt.sourceAndTypeRule(bt.watch.ID, bt.weight.ID, blockFrom, time.Time{})},
			{name: "record of another user", rule: bt.sampleRule("weigh-in of dominique", bt.watch.ID)},
		} {
			t.Run("not equal "+tc.name, func(t *testing.T) {
				_, err := bt.store.BlockRules().FindEqual(ctx, tc.rule)
				require.ErrorIs(t, err, store.ErrNotFound)
			})
		}
	})
}

// runBlockRulesBatches runs the cases of the reads and counts of a batch.
func runBlockRulesBatches(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given rules of each level of the user, and rules of another user, then a batch reads every
	// rule of the user of the source, type and source and type levels, and the record rules of the
	// user whose natural key is among those of the batch, sorted by id, never a rule of another user.
	// A batch of thousands of keys reads its rules too.
	t.Run("ListForBatchReadsTheScopeRulesAndTheRecordRulesOfItsKeys", func(t *testing.T) {
		t.Parallel()

		bt := newBlockRulesTest(t, newStore)
		ctx := t.Context()

		first := bt.mustCreateRule(ctx, t, bt.sampleRule("first", bt.watch.ID))
		phone := bt.mustCreateRule(ctx, t, bt.sourceRule(bt.phone.ID, time.Time{}, time.Time{}))
		bt.mustCreateRule(ctx, t, bt.sampleRule("second", bt.watch.ID))
		heart := bt.mustCreateRule(ctx, t, bt.typeRule(bt.heart.ID, blockFrom, time.Time{}))
		run := bt.mustCreateRule(ctx, t, bt.workoutRule("run", bt.phone.ID))
		watchWeight := bt.mustCreateRule(ctx, t, bt.sourceAndTypeRule(bt.watch.ID, bt.weight.ID, time.Time{}, time.Time{}))

		bt.mustCreateTheirRule(ctx, t, bt.sampleRule("first", bt.foreign.ID))
		theirTypeRule := bt.mustCreateTheirRule(ctx, t, bt.typeRule(bt.weight.ID, time.Time{}, time.Time{}))

		scope := []store.BlockRule{phone, heart, watchWeight}
		require.Equal(t, scope, bt.mustListForBatch(ctx, t, bt.user.ID), "a batch without keys")
		require.Equal(t, []store.BlockRule{first, phone, heart, run, watchWeight},
			bt.mustListForBatch(ctx, t, bt.user.ID, "run", "unknown", "first", "first"))
		require.Equal(t, []store.BlockRule{theirTypeRule}, bt.mustListForBatch(ctx, t, bt.other.ID, "run"),
			"the rules of another user")

		many := make([]string, 0, 12_000)
		for i := range 12_000 {
			many = append(many, fmt.Sprintf("key %d", i))
		}

		many[7_777] = "run"
		require.Equal(t, []store.BlockRule{phone, heart, run, watchWeight}, bt.mustListForBatch(ctx, t, bt.user.ID, many...))
	})

	// Given rules of the user, when a batch adds the records that each dropped, then their blocked
	// counts grow by them, call after call. Given a rule of another user among the counts, then
	// AddBlocked returns store.ErrNotFound and adds none of them.
	t.Run("AddBlockedAddsTheRecordsThatEachRuleDropped", func(t *testing.T) {
		t.Parallel()

		bt := newBlockRulesTest(t, newStore)
		ctx := t.Context()

		weighIn := bt.mustCreateRule(ctx, t, bt.sampleRule("weigh-in", bt.watch.ID))
		heart := bt.mustCreateRule(ctx, t, bt.typeRule(bt.heart.ID, time.Time{}, time.Time{}))
		phone := bt.mustCreateRule(ctx, t, bt.sourceRule(bt.phone.ID, time.Time{}, time.Time{}))

		theirRule := bt.mustCreateTheirRule(ctx, t, bt.typeRule(bt.heart.ID, time.Time{}, time.Time{}))

		require.NoError(t, bt.store.BlockRules().AddBlocked(ctx, bt.user.ID, map[int64]int64{weighIn.ID: 1, heart.ID: 2}))
		require.NoError(t, bt.store.BlockRules().AddBlocked(ctx, bt.user.ID, map[int64]int64{heart.ID: 3}))
		require.NoError(t, bt.store.BlockRules().AddBlocked(ctx, bt.user.ID, map[int64]int64{}))

		want := []store.BlockRule{withBlocked(weighIn, 1), withBlocked(heart, 5), phone}
		require.Equal(t, want, bt.mustListForBatch(ctx, t, bt.user.ID, "weigh-in"))

		err := bt.store.BlockRules().AddBlocked(ctx, bt.user.ID, map[int64]int64{phone.ID: 1, theirRule.ID: 1})
		require.ErrorIs(t, err, store.ErrNotFound)
		require.Equal(t, want, bt.mustListForBatch(ctx, t, bt.user.ID, "weigh-in"))
		require.Equal(t, []store.BlockRule{theirRule}, bt.mustListForBatch(ctx, t, bt.other.ID))
	})
}

// runBlockRulesMoveSource runs the cases of the moves of the rules of a merged source.
func runBlockRulesMoveSource(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given rules of the watch, the phone, a type, and of another user, then ListOfSource returns the
	// rules of a source of the user, record rules included, sorted by id, and none for the source of
	// another user.
	t.Run("ListOfSourceReturnsTheRulesOfASource", func(t *testing.T) {
		t.Parallel()

		bt := newBlockRulesTest(t, newStore)
		ctx := t.Context()

		weighIn := bt.mustCreateRule(ctx, t, bt.sampleRule("weigh-in", bt.watch.ID))
		phone := bt.mustCreateRule(ctx, t, bt.sourceRule(bt.phone.ID, time.Time{}, time.Time{}))
		bt.mustCreateRule(ctx, t, bt.typeRule(bt.heart.ID, time.Time{}, time.Time{}))
		watchWeight := bt.mustCreateRule(ctx, t, bt.sourceAndTypeRule(bt.watch.ID, bt.weight.ID, time.Time{}, time.Time{}))
		run := bt.mustCreateRule(ctx, t, bt.workoutRule("run", bt.watch.ID))

		bt.mustCreateTheirRule(ctx, t, bt.sourceRule(bt.foreign.ID, time.Time{}, time.Time{}))

		require.Equal(t, []store.BlockRule{weighIn, watchWeight, run}, bt.mustListOfSource(ctx, t, bt.watch.ID))
		require.Equal(t, []store.BlockRule{phone}, bt.mustListOfSource(ctx, t, bt.phone.ID))
		require.Empty(t, bt.mustListOfSource(ctx, t, bt.foreign.ID))
	})

	// Given rules of the phone, and rules of the watch, when MoveSource moves the rules of the phone
	// to the watch, then its source and source and type rules name the watch, its record rules name
	// the watch with the key that the moves give them, or keep their key when the moves leave them
	// out, and each keeps its id, origin, time range, count and creation time. A moved rule equal to
	// a rule of the watch is removed, and its blocked count added to that one. The rules of the type
	// stay as they are.
	t.Run("MoveSourceMovesTheRulesAndMergesThoseEqualToARuleOfTheTarget", func(t *testing.T) {
		t.Parallel()

		bt := newBlockRulesTest(t, newStore)
		ctx := t.Context()

		watchKept := bt.mustCreateRule(ctx, t, bt.sourceRule(bt.watch.ID, blockFrom, blockTo))
		watchRecord := bt.mustCreateRule(ctx, t, bt.sampleRule("weigh-in of the watch", bt.watch.ID))
		heart := bt.mustCreateRule(ctx, t, bt.typeRule(bt.heart.ID, time.Time{}, time.Time{}))

		phoneSource := bt.mustCreateRule(ctx, t, bt.sourceRule(bt.phone.ID, blockFrom, time.Time{}))
		phoneEqual := bt.mustCreateRule(ctx, t, bt.sourceRule(bt.phone.ID, blockFrom, blockTo))
		phoneWeight := bt.mustCreateRule(ctx, t, bt.sourceAndTypeRule(bt.phone.ID, bt.weight.ID, time.Time{}, blockTo))
		raw := bt.mustCreateRule(ctx, t, bt.sampleRule("raw weigh-in of the phone", bt.phone.ID))
		uuid := bt.mustCreateRule(ctx, t, bt.workoutRule("run of its uuid", bt.phone.ID))
		sameRecord := bt.mustCreateRule(ctx, t, bt.sampleRule("weigh-in moved to the watch", bt.phone.ID))

		require.NoError(t, bt.store.BlockRules().AddBlocked(ctx, bt.user.ID, map[int64]int64{
			watchKept.ID: 2, watchRecord.ID: 4, phoneEqual.ID: 3, sameRecord.ID: 1, raw.ID: 7,
		}))

		require.NoError(t, bt.store.BlockRules().MoveSource(ctx, bt.user.ID, bt.phone.ID, bt.watch.ID, []store.Move{
			{ID: raw.ID, NaturalKey: []byte("raw weigh-in of the watch")},
			{ID: sameRecord.ID, NaturalKey: []byte("weigh-in of the watch")},
		}))

		require.Empty(t, bt.mustListOfSource(ctx, t, bt.phone.ID))

		movedSource, movedWeight, movedRaw, movedUUID := phoneSource, phoneWeight, withBlocked(raw, 7), uuid
		movedSource.SourceID, movedWeight.SourceID, movedRaw.SourceID, movedUUID.SourceID = bt.watch.ID, bt.watch.ID, bt.watch.ID, bt.watch.ID

		movedRecord := *raw.Record
		movedRecord.NaturalKey = []byte("raw weigh-in of the watch")
		movedRaw.Record = &movedRecord

		require.Equal(t, []store.BlockRule{
			withBlocked(watchKept, 5), withBlocked(watchRecord, 5), movedSource, movedWeight, movedRaw, movedUUID,
		}, bt.mustListOfSource(ctx, t, bt.watch.ID))
		require.Equal(t, []store.BlockRule{withBlocked(watchKept, 5), heart, movedSource, movedWeight},
			bt.mustListForBatch(ctx, t, bt.user.ID), "the rule of the type stays")
	})

	// Given rules of the phone, when MoveSource is given a target that the user does not have or an
	// empty key, then it returns store.ErrInvalid, and when a move names a rule that is not a record
	// rule of the phone, store.ErrNotFound. It moves nothing then.
	t.Run("MoveSourceRefusesAnotherTargetOrRule", func(t *testing.T) {
		t.Parallel()

		bt := newBlockRulesTest(t, newStore)
		ctx := t.Context()

		phoneSource := bt.mustCreateRule(ctx, t, bt.sourceRule(bt.phone.ID, time.Time{}, time.Time{}))
		raw := bt.mustCreateRule(ctx, t, bt.sampleRule("raw weigh-in of the phone", bt.phone.ID))
		ofTheWatch := bt.mustCreateRule(ctx, t, bt.sampleRule("raw weigh-in of the watch", bt.watch.ID))
		before := bt.mustListOfSource(ctx, t, bt.phone.ID)

		for _, tc := range []struct {
			name  string
			to    int64
			moves []store.Move
			want  error
		}{
			{name: "source of another user", to: bt.foreign.ID, want: store.ErrInvalid},
			{name: "empty key", to: bt.watch.ID, moves: []store.Move{{ID: raw.ID}}, want: store.ErrInvalid},
			{name: "source rule", to: bt.watch.ID, moves: []store.Move{{ID: phoneSource.ID, NaturalKey: []byte("key")}}, want: store.ErrNotFound},
			{name: "rule of another source", to: bt.watch.ID, moves: []store.Move{
				{ID: raw.ID, NaturalKey: []byte("moved")}, {ID: ofTheWatch.ID, NaturalKey: []byte("key")},
			}, want: store.ErrNotFound},
		} {
			t.Run(tc.name, func(t *testing.T) {
				err := bt.store.BlockRules().MoveSource(ctx, bt.user.ID, bt.phone.ID, tc.to, tc.moves)
				require.ErrorIs(t, err, tc.want)
				require.Equal(t, before, bt.mustListOfSource(ctx, t, bt.phone.ID))
			})
		}
	})

	// Given rules of the phone, when the phone is deleted, as the end of a merge deletes it, then its
	// rules go with it.
	t.Run("TheRulesOfADeletedSourceGoWithIt", func(t *testing.T) {
		t.Parallel()

		bt := newBlockRulesTest(t, newStore)
		ctx := t.Context()

		bt.mustCreateRule(ctx, t, bt.sourceRule(bt.phone.ID, time.Time{}, time.Time{}))
		bt.mustCreateRule(ctx, t, bt.sampleRule("raw weigh-in of the phone", bt.phone.ID))
		watch := bt.mustCreateRule(ctx, t, bt.sourceRule(bt.watch.ID, time.Time{}, time.Time{}))

		require.NoError(t, bt.store.Sources().StartMerge(ctx, bt.user.ID, bt.watch.ID, []int64{bt.phone.ID}))
		require.NoError(t, bt.store.Sources().FinishMerge(ctx, bt.user.ID, bt.phone.ID))

		require.Empty(t, bt.mustListOfSource(ctx, t, bt.phone.ID))
		require.Equal(t, []store.BlockRule{watch}, bt.mustListForBatch(ctx, t, bt.user.ID, "raw weigh-in of the phone"))
	})
}

// runBlockRulesManage runs the cases of the list, the reads and the removals of the rules page.
func runBlockRulesManage(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given rules of the user created at different times, a record rule included, and a rule of
	// another user, then List returns the rules of the user newest first by creation time then id, at
	// most page.Limit of them, after page.After: a rule created later with an earlier time comes after
	// the others. Following the position of the last rule of each page lists every rule once, never a
	// rule of another user. Given a limit below 1, then store.ErrInvalid.
	t.Run("ListReturnsTheRulesOfTheUserNewestFirstByPage", func(t *testing.T) {
		t.Parallel()

		bt := newBlockRulesTest(t, newStore)
		ctx := t.Context()

		weighIn := bt.mustCreateRule(ctx, t, bt.sampleRule("weigh-in", bt.watch.ID))
		phone := bt.mustCreateRule(ctx, t, bt.sourceRule(bt.phone.ID, blockFrom, time.Time{}))
		theirs := bt.mustCreateTheirRule(ctx, t, bt.typeRule(bt.weight.ID, time.Time{}, time.Time{}))

		bt.clock.Set(blockRulesTime.Add(time.Minute))
		heart := bt.mustCreateRule(ctx, t, bt.typeRule(bt.heart.ID, time.Time{}, time.Time{}))

		bt.clock.Set(blockRulesTime.Add(-time.Minute))
		run := bt.mustCreateRule(ctx, t, bt.workoutRule("run", bt.watch.ID))

		require.NoError(t, bt.store.BlockRules().AddBlocked(ctx, bt.user.ID, map[int64]int64{phone.ID: 3}))

		got, err := bt.store.BlockRules().List(ctx, bt.user.ID, store.PageRequest{Limit: 2})
		require.NoError(t, err)
		require.Equal(t, []store.BlockRule{heart, withBlocked(phone, 3)}, got)
		require.Equal(t, store.Cursor{At: blockRulesUTC, ID: phone.ID}, got[1].Cursor())

		got, err = bt.store.BlockRules().List(ctx, bt.user.ID, store.PageRequest{After: got[1].Cursor(), Limit: 2})
		require.NoError(t, err)
		require.Equal(t, []store.BlockRule{weighIn, run}, got)

		got, err = bt.store.BlockRules().List(ctx, bt.user.ID, store.PageRequest{After: run.Cursor(), Limit: 2})
		require.NoError(t, err)
		require.Empty(t, got)

		got, err = bt.store.BlockRules().List(ctx, bt.other.ID, store.PageRequest{Limit: 10})
		require.NoError(t, err)
		require.Equal(t, []store.BlockRule{theirs}, got)

		_, err = bt.store.BlockRules().List(ctx, bt.user.ID, store.PageRequest{Limit: 0})
		require.ErrorIs(t, err, store.ErrInvalid)
	})

	// Given rules of the user and of another user, then Get returns a rule of the user as the list
	// gives it, its blocked count included, and store.ErrNotFound for a rule of another user or an
	// unknown id.
	t.Run("GetReturnsARuleOfTheUser", func(t *testing.T) {
		t.Parallel()

		bt := newBlockRulesTest(t, newStore)
		ctx := t.Context()

		weighIn := bt.mustCreateRule(ctx, t, bt.sampleRule("weigh-in", bt.watch.ID))
		watchWeight := bt.mustCreateRule(ctx, t, bt.sourceAndTypeRule(bt.watch.ID, bt.weight.ID, blockFrom, blockTo))
		theirs := bt.mustCreateTheirRule(ctx, t, bt.typeRule(bt.weight.ID, time.Time{}, time.Time{}))

		require.NoError(t, bt.store.BlockRules().AddBlocked(ctx, bt.user.ID, map[int64]int64{watchWeight.ID: 2}))

		got, err := bt.store.BlockRules().Get(ctx, bt.user.ID, weighIn.ID)
		require.NoError(t, err)
		require.Equal(t, weighIn, got)

		got, err = bt.store.BlockRules().Get(ctx, bt.user.ID, watchWeight.ID)
		require.NoError(t, err)
		require.Equal(t, withBlocked(watchWeight, 2), got)

		for name, id := range map[string]int64{"rule of another user": theirs.ID, "unknown id": theirs.ID + 1000} {
			_, err := bt.store.BlockRules().Get(ctx, bt.user.ID, id)
			require.ErrorIs(t, err, store.ErrNotFound, name)
		}
	})

	// Given rules of the user, when Delete removes one, then it is gone, from Get, the list and the
	// batches, and the other rules stay. Given a rule of another user, an unknown id or a rule removed
	// already, then store.ErrNotFound, and nothing is removed.
	t.Run("DeleteRemovesARuleOfTheUser", func(t *testing.T) {
		t.Parallel()

		bt := newBlockRulesTest(t, newStore)
		ctx := t.Context()

		weighIn := bt.mustCreateRule(ctx, t, bt.sampleRule("weigh-in", bt.watch.ID))
		heart := bt.mustCreateRule(ctx, t, bt.typeRule(bt.heart.ID, time.Time{}, time.Time{}))
		phone := bt.mustCreateRule(ctx, t, bt.sourceRule(bt.phone.ID, time.Time{}, time.Time{}))
		theirs := bt.mustCreateTheirRule(ctx, t, bt.typeRule(bt.heart.ID, time.Time{}, time.Time{}))

		require.NoError(t, bt.store.BlockRules().Delete(ctx, bt.user.ID, heart.ID))

		_, err := bt.store.BlockRules().Get(ctx, bt.user.ID, heart.ID)
		require.ErrorIs(t, err, store.ErrNotFound)

		list, err := bt.store.BlockRules().List(ctx, bt.user.ID, store.PageRequest{Limit: 10})
		require.NoError(t, err)
		require.Equal(t, []store.BlockRule{phone, weighIn}, list)
		require.Equal(t, []store.BlockRule{weighIn, phone}, bt.mustListForBatch(ctx, t, bt.user.ID, "weigh-in"))

		require.NoError(t, bt.store.BlockRules().Delete(ctx, bt.user.ID, weighIn.ID))
		require.Equal(t, []store.BlockRule{phone}, bt.mustListForBatch(ctx, t, bt.user.ID, "weigh-in"))

		for name, id := range map[string]int64{
			"rule of another user": theirs.ID, "unknown id": theirs.ID + 1000, "removed already": heart.ID,
		} {
			err := bt.store.BlockRules().Delete(ctx, bt.user.ID, id)
			require.ErrorIs(t, err, store.ErrNotFound, name)
		}

		require.Equal(t, []store.BlockRule{phone}, bt.mustListForBatch(ctx, t, bt.user.ID))
		require.Equal(t, []store.BlockRule{theirs}, bt.mustListForBatch(ctx, t, bt.other.ID))
	})
}
