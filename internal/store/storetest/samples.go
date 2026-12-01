package storetest

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
)

// samplesTime has sub-millisecond digits and a non-UTC zone, so that the suite checks that the
// times of a sample are truncated to the millisecond and returned in UTC.
var samplesTime = time.Date(2026, 11, 12, 8, 30, 0, 123_456_789, time.FixedZone("CET", 3600))

// samplesUTC is samplesTime truncated to the millisecond, in UTC.
var samplesUTC = time.Date(2026, 11, 12, 7, 30, 0, 123_000_000, time.UTC)

// allTime is a range that holds every sample of the suite.
var allTime = store.SamplesQuery{From: time.Unix(0, 0), To: time.Date(2100, 1, 1, 0, 0, 0, 0, time.UTC)}

// samplesTest holds a store with two users, a source of each and a second source of the user, and a
// quantity and a category type.
type samplesTest struct {
	store   store.Store
	user    store.User
	other   store.User
	source  store.Source
	foreign store.Source
	// phone is the second source of the user.
	phone    store.Source
	heart    store.MetricType
	standing store.MetricType
}

func newSamplesTest(t *testing.T, newStore NewStoreFunc) samplesTest {
	t.Helper()

	s := newStore(t, clock.NewFake(samplesTime))
	ctx := t.Context()
	user := mustCreateUser(ctx, t, s.Users(), newUser("camille", "camille@example.com"))
	other := mustCreateUser(ctx, t, s.Users(), newUser("dominique", "dominique@example.com"))

	heart, err := s.MetricTypes().EnsureUncurated(ctx, "HKQuantityTypeIdentifierHeartRate", catalog.KindQuantity, "count/min")
	require.NoError(t, err)

	standing, err := s.MetricTypes().EnsureUncurated(ctx, "HKCategoryTypeIdentifierAppleStandHour", catalog.KindCategory, "count")
	require.NoError(t, err)

	return samplesTest{
		store:    s,
		user:     user,
		other:    other,
		source:   mustResolve(ctx, t, s.Sources(), user.ID, watchInfo, store.SourceWatch, samplesTime),
		foreign:  mustResolve(ctx, t, s.Sources(), other.ID, watchInfo, store.SourceWatch, samplesTime),
		phone:    mustResolve(ctx, t, s.Sources(), user.ID, sourceInfo("iPhone de Camille", "iPhone"), store.SourcePhone, samplesTime),
		heart:    heart,
		standing: standing,
	}
}

// heartRate returns a raw heart rate sample of the user of st, keyed by key, starting at start and
// lasting a minute, to store with rule.
func (st samplesTest) heartRate(key string, start time.Time, value float64, rule store.ConflictRule) store.NewSample {
	return store.NewSample{
		Sample: store.Sample{
			TypeID:     st.heart.ID,
			SourceID:   st.source.ID,
			Start:      start,
			End:        start.Add(time.Minute),
			UTCOffset:  3600,
			Value:      value,
			Origin:     store.OriginXML,
			ImportID:   42,
			NaturalKey: []byte(key),
		},
		OnConflict: rule,
	}
}

// standHour returns a stand hour sample of the user of st, keyed stood, starting at start.
func (st samplesTest) standHour(start time.Time) store.NewSample {
	sample := st.heartRate("stood", start, 1, store.ConflictIgnore)
	sample.TypeID = st.standing.ID
	sample.Category = "stood"

	return sample
}

// foreignHeartRate is heartRate for the other user of st.
func (st samplesTest) foreignHeartRate(key string, start time.Time, value float64) store.NewSample {
	sample := st.heartRate(key, start, value, store.ConflictIgnore)
	sample.SourceID = st.foreign.ID

	return sample
}

func (st samplesTest) mustUpsert(ctx context.Context, t *testing.T, userID int64, samples ...store.NewSample) store.UpsertResult {
	t.Helper()

	got, err := st.store.Samples().Upsert(ctx, userID, samples)
	require.NoError(t, err)

	return got
}

// mustListAll returns every sample of userID and of typeID, read in pages of pageSize.
func (st samplesTest) mustListAll(ctx context.Context, t *testing.T, userID, typeID int64, pageSize int) []store.Sample {
	t.Helper()

	query := allTime
	query.TypeID = typeID
	query.Limit = pageSize

	var all []store.Sample

	for {
		page, err := st.store.Samples().List(ctx, userID, query)
		require.NoError(t, err)
		require.LessOrEqual(t, len(page), pageSize)

		all = append(all, page...)

		if len(page) < pageSize {
			return all
		}

		query.After = page[len(page)-1].Cursor()
	}
}

func (st samplesTest) mustStats(ctx context.Context, t *testing.T, userID int64) []store.SampleStats {
	t.Helper()

	got, err := st.store.Samples().Stats(ctx, userID)
	require.NoError(t, err)

	return got
}

// stored returns sample as the store returns it for userID, with id.
func stored(sample store.NewSample, userID, id int64) store.Sample {
	got := sample.Sample
	got.ID = id
	got.UserID = userID
	got.Start = got.Start.UTC().Truncate(time.Millisecond)
	got.End = got.End.UTC().Truncate(time.Millisecond)

	return got
}

func ptr(v float64) *float64 {
	return &v
}

// RunSamples runs the SamplesRepository contract against the stores returned by newStore.
func RunSamples(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	runSamplesUpsert(t, newStore)
	runSamplesConflicts(t, newStore)
	runSamplesInvalid(t, newStore)
	runSamplesStats(t, newStore)
	runSamplesList(t, newStore)
	runSamplesDelete(t, newStore)
	runSamplesDeleteByKey(t, newStore)
	runSamplesListOverlapping(t, newStore)
	runSamplesOfSourcesAndTypes(t, newStore)
	runSamplesMoveSource(t, newStore)
	runSamplesDeleteByScope(t, newStore)
	runSamplesDeleteByIDs(t, newStore)
	runSamplesExtent(t, newStore)
}

// runSamplesUpsert runs the cases of the samples stored by an upsert.
func runSamplesUpsert(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given a batch of a pre-aggregated point with a uuid and metadata and of a category sample,
	// when Upsert runs, then both are inserted with every field, their times in UTC with millisecond
	// precision.
	t.Run("UpsertStoresEveryFieldOfEachSample", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		point := st.heartRate("point", samplesTime, 72.5, store.ConflictReplace)
		point.End = samplesTime.Add(time.Hour)
		point.UTCOffset = -16200
		point.Min = ptr(0)
		point.Max = ptr(131.25)
		point.Origin = store.OriginHAE
		point.ImportID = 7
		point.UUID = "4D2A8E3C-1F0B-4C6E-9A7D-2B5E8C1F3A90"
		point.NaturalKey = []byte{0x00, 0xff, 0x10, 0x80}
		point.Metadata = json.RawMessage(`{"HKMetadataKeyHeartRateMotionContext":1}`)

		stood := store.NewSample{
			Sample: store.Sample{
				TypeID:     st.standing.ID,
				SourceID:   st.source.ID,
				Start:      samplesTime,
				End:        samplesTime.Add(time.Hour),
				Value:      1,
				Category:   "stood",
				Origin:     store.OriginNative,
				NaturalKey: []byte("stood"),
			},
			OnConflict: store.ConflictUpdateIfChanged,
		}

		got := st.mustUpsert(ctx, t, st.user.ID, point, stood)
		require.Equal(t, store.UpsertResult{Inserted: 2}, got)

		points := st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10)
		require.Len(t, points, 1)
		require.NotZero(t, points[0].ID)
		require.Equal(t, samplesUTC, points[0].Start)
		require.Equal(t, stored(point, st.user.ID, points[0].ID), points[0])

		standHours := st.mustListAll(ctx, t, st.user.ID, st.standing.ID, 10)
		require.Len(t, standHours, 1)
		require.Equal(t, stored(stood, st.user.ID, standHours[0].ID), standHours[0])
		require.Nil(t, standHours[0].Min)
		require.Nil(t, standHours[0].Max)
		require.Nil(t, standHours[0].Metadata)
	})

	// Given a batch with a new sample and one of each rule on stored samples, of which the update if
	// changed one changed, when Upsert runs, then the result counts them: one inserted, two updated
	// and one duplicate.
	t.Run("UpsertCountsInsertedUpdatedAndDuplicateSamples", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		st.mustUpsert(ctx, t, st.user.ID,
			st.heartRate("a", samplesTime, 60, store.ConflictIgnore),
			st.heartRate("b", samplesTime, 61, store.ConflictIgnore),
			st.heartRate("c", samplesTime, 62, store.ConflictIgnore),
		)

		got := st.mustUpsert(ctx, t, st.user.ID,
			st.heartRate("a", samplesTime, 70, store.ConflictIgnore),
			st.heartRate("b", samplesTime, 71, store.ConflictUpdateIfChanged),
			st.heartRate("c", samplesTime, 62, store.ConflictReplace),
			st.heartRate("d", samplesTime, 63, store.ConflictIgnore),
		)
		require.Equal(t, store.UpsertResult{Inserted: 1, Updated: 2, Duplicates: 1}, got)

		require.Len(t, st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10), 4)
	})

	// Given two samples of one natural key in one batch, then the second one meets the first one as
	// stored, by its rule.
	t.Run("UpsertAppliesTheRuleToAnEarlierSampleOfTheBatch", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		got := st.mustUpsert(ctx, t, st.user.ID,
			st.heartRate("a", samplesTime, 60, store.ConflictIgnore),
			st.heartRate("a", samplesTime, 60, store.ConflictIgnore),
			st.heartRate("b", samplesTime, 61, store.ConflictReplace),
			st.heartRate("b", samplesTime, 65, store.ConflictReplace),
		)
		require.Equal(t, store.UpsertResult{Inserted: 2, Updated: 1, Duplicates: 1}, got)

		all := st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10)
		require.Len(t, all, 2)
		require.InDelta(t, 65, all[1].Value, 0)
	})

	// Given an empty batch, then Upsert counts nothing.
	t.Run("UpsertOfAnEmptyBatchCountsNothing", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)

		require.Equal(t, store.UpsertResult{}, st.mustUpsert(t.Context(), t, st.user.ID))
	})

	// Given the natural key of a sample of another user, then the sample is inserted, and each user
	// lists only their own.
	t.Run("UpsertOfTheNaturalKeyOfAnotherUserInserts", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		st.mustUpsert(ctx, t, st.other.ID, st.foreignHeartRate("a", samplesTime, 60))

		mine := st.heartRate("a", samplesTime, 80, store.ConflictIgnore)
		require.Equal(t, store.UpsertResult{Inserted: 1}, st.mustUpsert(ctx, t, st.user.ID, mine))

		own := st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10)
		require.Len(t, own, 1)
		require.Equal(t, stored(mine, st.user.ID, own[0].ID), own[0])

		foreign := st.mustListAll(ctx, t, st.other.ID, st.heart.ID, 10)
		require.Len(t, foreign, 1)
		require.InDelta(t, 60, foreign[0].Value, 0)
		require.Equal(t, st.other.ID, foreign[0].UserID)
	})
}

// runSamplesConflicts runs the cases of the conflict rules.
func runSamplesConflicts(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given the rule ignore and a natural key already stored, then the sample is a duplicate and the
	// stored one is unchanged, even with other values.
	t.Run("IgnoreKeepsTheStoredSample", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		first := st.heartRate("a", samplesTime, 60, store.ConflictIgnore)
		st.mustUpsert(ctx, t, st.user.ID, first)
		before := st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10)

		again := st.heartRate("a", samplesTime.Add(time.Hour), 99, store.ConflictIgnore)
		again.Min = ptr(1)
		again.Max = ptr(2)
		again.ImportID = 43
		again.Metadata = json.RawMessage(`{"other":true}`)

		require.Equal(t, store.UpsertResult{Duplicates: 1}, st.mustUpsert(ctx, t, st.user.ID, again))
		require.Equal(t, before, st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10))
	})

	// Given the rule update if changed and a stored sample, then the same value, min, max and
	// category value count as a duplicate and leave it unchanged, and a change of one of them counts
	// as updated and replaces all four, the other fields being kept.
	t.Run("UpdateIfChangedUpdatesOnlyAChangedValue", func(t *testing.T) {
		t.Parallel()

		cases := []struct {
			name   string
			change func(*store.NewSample)
			want   store.UpsertResult
		}{
			{"SameValue", func(*store.NewSample) {}, store.UpsertResult{Duplicates: 1}},
			{"OtherFieldsOnly", func(s *store.NewSample) {
				s.ImportID = 43
				s.Metadata = json.RawMessage(`{"other":true}`)
			}, store.UpsertResult{Duplicates: 1}},
			{"NewValue", func(s *store.NewSample) { s.Value = 64 }, store.UpsertResult{Updated: 1}},
			{"NewMin", func(s *store.NewSample) { s.Min = ptr(51) }, store.UpsertResult{Updated: 1}},
			{"NoMax", func(s *store.NewSample) { s.Max = nil }, store.UpsertResult{Updated: 1}},
			{"NewCategory", func(s *store.NewSample) { s.Category = "idle" }, store.UpsertResult{Updated: 1}},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				t.Parallel()

				st := newSamplesTest(t, newStore)
				ctx := t.Context()

				first := st.heartRate("a", samplesTime, 63, store.ConflictUpdateIfChanged)
				first.Min = ptr(50)
				first.Max = ptr(80)
				first.Category = "stood"
				first.UUID = "8F14E45F-CEEA-467A-A866-051F0A5BBA11"
				first.Metadata = json.RawMessage(`{"first":true}`)
				st.mustUpsert(ctx, t, st.user.ID, first)
				before := st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10)

				again := first
				tc.change(&again)

				require.Equal(t, tc.want, st.mustUpsert(ctx, t, st.user.ID, again))

				want := before[0]
				want.Value, want.Min, want.Max, want.Category = again.Value, again.Min, again.Max, again.Category
				require.Equal(t, []store.Sample{want}, st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10))
			})
		}
	})

	// Given the rule replace and a stored sample, then its value, min and max are replaced, and the
	// sample counts as updated, also with the same values. The other fields are kept.
	t.Run("ReplaceReplacesValueMinAndMax", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		first := st.heartRate("a", samplesTime, 70, store.ConflictReplace)
		first.Min = ptr(55)
		first.Max = ptr(90)
		first.Origin = store.OriginHAE
		st.mustUpsert(ctx, t, st.user.ID, first)
		before := st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10)

		again := st.heartRate("a", samplesTime, 72, store.ConflictReplace)
		again.Min = ptr(54)
		again.Max = nil
		again.Origin = store.OriginNative
		again.Category = "ignored"

		require.Equal(t, store.UpsertResult{Updated: 1}, st.mustUpsert(ctx, t, st.user.ID, again))

		want := before[0]
		want.Value, want.Min, want.Max = 72, ptr(54), nil
		require.Equal(t, []store.Sample{want}, st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10))

		require.Equal(t, store.UpsertResult{Updated: 1}, st.mustUpsert(ctx, t, st.user.ID, again), "the same values")
		require.Equal(t, []store.Sample{want}, st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10))
	})
}

// runSamplesInvalid runs the cases of the batches that Upsert refuses.
func runSamplesInvalid(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given a batch whose last sample is invalid, then Upsert answers ErrInvalid and writes nothing
	// of the batch: neither its samples nor their data availability.
	cases := []struct {
		name  string
		spoil func(st samplesTest, s *store.NewSample)
	}{
		{"UnknownType", func(st samplesTest, s *store.NewSample) { s.TypeID = st.heart.ID + st.standing.ID + 1 }},
		{"SourceOfAnotherUser", func(st samplesTest, s *store.NewSample) { s.SourceID = st.foreign.ID }},
		{"UnknownSource", func(st samplesTest, s *store.NewSample) { s.SourceID = st.source.ID + st.foreign.ID + 1 }},
		{"EmptyNaturalKey", func(_ samplesTest, s *store.NewSample) { s.NaturalKey = nil }},
		{"UnknownRule", func(_ samplesTest, s *store.NewSample) { s.OnConflict = "merge" }},
		{"UnknownOrigin", func(_ samplesTest, s *store.NewSample) { s.Origin = "csv" }},
		{"EndBeforeStart", func(_ samplesTest, s *store.NewSample) { s.End = s.Start.Add(-time.Millisecond) }},
		{"MetadataNotJSON", func(_ samplesTest, s *store.NewSample) { s.Metadata = json.RawMessage(`{"a":`) }},
		{"MetadataNotAnObject", func(_ samplesTest, s *store.NewSample) { s.Metadata = json.RawMessage(`[1]`) }},
	}

	for _, tc := range cases {
		t.Run("UpsertRefusesABatchWith"+tc.name, func(t *testing.T) {
			t.Parallel()

			st := newSamplesTest(t, newStore)
			ctx := t.Context()

			bad := st.heartRate("bad", samplesTime.Add(time.Hour), 70, store.ConflictIgnore)
			tc.spoil(st, &bad)
			batch := []store.NewSample{st.heartRate("good", samplesTime, 60, store.ConflictIgnore), bad}

			_, err := st.store.Samples().Upsert(ctx, st.user.ID, batch)
			require.ErrorIs(t, err, store.ErrInvalid)

			// A caller that commits its transaction despite the error still writes nothing of the
			// batch.
			require.NoError(t, st.store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
				_, err := tx.Samples().Upsert(ctx, st.user.ID, batch)
				require.ErrorIs(t, err, store.ErrInvalid)

				return nil
			}))

			require.Empty(t, st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10))
			require.Empty(t, st.mustStats(ctx, t, st.user.ID))
		})
	}

	// Given an unknown user, then Upsert answers ErrInvalid, since no source belongs to them.
	t.Run("UpsertRefusesAnUnknownUser", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)

		_, err := st.store.Samples().Upsert(t.Context(), st.user.ID+st.other.ID+1,
			[]store.NewSample{st.heartRate("a", samplesTime, 60, store.ConflictIgnore)})
		require.ErrorIs(t, err, store.ErrInvalid)
	})
}

// runSamplesStats runs the cases of the data availability.
func runSamplesStats(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given samples of two types, then Stats returns, per type sorted by id, the first and last
	// start and the count of the samples of the user. Duplicates and updates count nothing, and
	// another user has their own.
	t.Run("StatsGivesTheFirstAndLastStartAndTheCountPerType", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		require.Empty(t, st.mustStats(ctx, t, st.user.ID))

		stood := st.standHour(samplesTime.Add(2 * time.Hour))

		st.mustUpsert(ctx, t, st.user.ID,
			st.heartRate("a", samplesTime.Add(time.Hour), 60, store.ConflictIgnore),
			st.heartRate("b", samplesTime, 61, store.ConflictIgnore),
			stood,
		)
		st.mustUpsert(ctx, t, st.user.ID,
			st.heartRate("c", samplesTime.Add(-time.Hour), 62, store.ConflictIgnore),
			st.heartRate("a", samplesTime.Add(-2*time.Hour), 70, store.ConflictUpdateIfChanged),
			st.heartRate("b", samplesTime.Add(3*time.Hour), 71, store.ConflictReplace),
		)
		st.mustUpsert(ctx, t, st.other.ID, st.foreignHeartRate("a", samplesTime.Add(-24*time.Hour), 60))

		require.Equal(t, []store.SampleStats{
			{TypeID: st.heart.ID, FirstAt: samplesUTC.Add(-time.Hour), LastAt: samplesUTC.Add(time.Hour), Count: 3},
			{TypeID: st.standing.ID, FirstAt: samplesUTC.Add(2 * time.Hour), LastAt: samplesUTC.Add(2 * time.Hour), Count: 1},
		}, st.mustStats(ctx, t, st.user.ID))

		require.Equal(t, []store.SampleStats{
			{TypeID: st.heart.ID, FirstAt: samplesUTC.Add(-24 * time.Hour), LastAt: samplesUTC.Add(-24 * time.Hour), Count: 1},
		}, st.mustStats(ctx, t, st.other.ID))
	})

	// Given samples of two types of a user, a sample of another user and a removed sample, then
	// CountByUsers returns the number of samples of each user asked for, every type together, and
	// leaves out the users without samples.
	t.Run("CountByUsersCountsTheSamplesOfEachUser", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		st.mustUpsert(ctx, t, st.user.ID,
			st.heartRate("a", samplesTime, 60, store.ConflictIgnore),
			st.heartRate("b", samplesTime.Add(time.Hour), 61, store.ConflictIgnore),
			st.heartRate("c", samplesTime.Add(2*time.Hour), 62, store.ConflictIgnore),
			st.standHour(samplesTime),
		)
		st.mustUpsert(ctx, t, st.user.ID, st.heartRate("a", samplesTime, 70, store.ConflictReplace))
		st.mustUpsert(ctx, t, st.other.ID, st.foreignHeartRate("a", samplesTime, 60))

		_, err := st.store.Samples().DeleteByKey(ctx, st.user.ID, []byte("c"))
		require.NoError(t, err)

		got, err := st.store.Samples().CountByUsers(ctx, []int64{st.user.ID, st.other.ID})
		require.NoError(t, err)
		require.Equal(t, map[int64]int64{st.user.ID: 3, st.other.ID: 1}, got)

		got, err = st.store.Samples().CountByUsers(ctx, []int64{st.other.ID})
		require.NoError(t, err)
		require.Equal(t, map[int64]int64{st.other.ID: 1}, got)

		lonely := mustCreateUser(ctx, t, st.store.Users(), newUser("eden", "eden@example.com"))

		got, err = st.store.Samples().CountByUsers(ctx, []int64{lonely.ID})
		require.NoError(t, err)
		require.Empty(t, got)

		got, err = st.store.Samples().CountByUsers(ctx, nil)
		require.NoError(t, err)
		require.Empty(t, got)
	})

	// Given any sequence of random batches of two users, over a few natural keys, both types, two
	// sources and every rule, each followed or not by the deletion of a key, then after each batch
	// Stats and the sample counts of the sources equal a computation over the samples that List
	// returns.
	for seed := range uint64(8) {
		t.Run(fmt.Sprintf("StatsMatchTheSamplesAfterRandomBatches/Seed%d", seed), func(t *testing.T) {
			t.Parallel()

			st := newSamplesTest(t, newStore)
			ctx := t.Context()
			rng := rand.New(rand.NewPCG(seed, seed^0x5eed)) //nolint:gosec // G404: a reproducible test sequence
			rules := []store.ConflictRule{store.ConflictIgnore, store.ConflictUpdateIfChanged, store.ConflictReplace}

			for batch := range 12 {
				userID := st.user.ID
				if rng.IntN(3) == 0 {
					userID = st.other.ID
				}

				samples := make([]store.NewSample, rng.IntN(9))
				for i := range samples {
					sample := st.heartRate(fmt.Sprintf("key-%d", rng.IntN(15)),
						samplesTime.Add(time.Duration(rng.IntN(48*60)-24*60)*time.Minute), float64(rng.IntN(3)),
						rules[rng.IntN(len(rules))])
					if rng.IntN(2) == 0 {
						sample.TypeID = st.standing.ID
					}

					if userID == st.other.ID {
						sample.SourceID = st.foreign.ID
					} else if rng.IntN(2) == 0 {
						sample.SourceID = st.phone.ID
					}

					samples[i] = sample
				}

				st.mustUpsert(ctx, t, userID, samples...)

				if rng.IntN(2) == 0 {
					_, err := st.store.Samples().DeleteByKey(ctx, userID, []byte(fmt.Sprintf("key-%d", rng.IntN(15))))
					if !errors.Is(err, store.ErrNotFound) {
						require.NoError(t, err)
					}
				}

				for _, user := range []int64{st.user.ID, st.other.ID} {
					require.Equal(t, st.statsOfTable(ctx, t, user), st.mustStats(ctx, t, user), "batch %d", batch)
					require.Equal(t, st.sourceCountsOfTable(ctx, t, user), st.mustSampleCounts(ctx, t, user), "batch %d", batch)
				}
			}
		})
	}
}

// statsOfTable computes the data availability of userID from the samples that List returns.
func (st samplesTest) statsOfTable(ctx context.Context, t *testing.T, userID int64) []store.SampleStats {
	t.Helper()

	stats := []store.SampleStats{}

	for _, typeID := range []int64{st.heart.ID, st.standing.ID} {
		samples := st.mustListAll(ctx, t, userID, typeID, 7)
		if len(samples) == 0 {
			continue
		}

		typeStats := store.SampleStats{TypeID: typeID, FirstAt: samples[0].Start, LastAt: samples[0].Start}
		for _, sample := range samples {
			if sample.Start.Before(typeStats.FirstAt) {
				typeStats.FirstAt = sample.Start
			}

			if sample.Start.After(typeStats.LastAt) {
				typeStats.LastAt = sample.Start
			}

			typeStats.Count++
		}

		stats = append(stats, typeStats)
	}

	slices.SortFunc(stats, func(a, b store.SampleStats) int { return cmp.Compare(a.TypeID, b.TypeID) })

	return stats
}

// sourceCountsOfTable computes the sample count of each source of userID from the samples that List
// returns.
func (st samplesTest) sourceCountsOfTable(ctx context.Context, t *testing.T, userID int64) map[int64]int64 {
	t.Helper()

	counts := map[int64]int64{}

	for _, typeID := range []int64{st.heart.ID, st.standing.ID} {
		for _, sample := range st.mustListAll(ctx, t, userID, typeID, 7) {
			counts[sample.SourceID]++
		}
	}

	return counts
}

func (st samplesTest) mustSampleCounts(ctx context.Context, t *testing.T, userID int64) map[int64]int64 {
	t.Helper()

	got, err := st.store.Sources().SampleCounts(ctx, userID)
	require.NoError(t, err)

	return got
}

// runSamplesList runs the cases of List.
func runSamplesList(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given samples of a user inserted out of order, of two types, and samples of another user,
	// when List reads a type and a range in pages, then it returns the samples of that user, type
	// and range, ordered by start then id, each once.
	t.Run("ListReturnsTheSamplesOfTheUserTypeAndRangeByStartInPages", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		at := func(hours int) time.Time { return samplesTime.Add(time.Duration(hours) * time.Hour) }
		stood := st.standHour(at(2))

		st.mustUpsert(ctx, t, st.user.ID,
			st.heartRate("before", at(-1), 1, store.ConflictIgnore),
			st.heartRate("third", at(3), 1, store.ConflictIgnore),
			st.heartRate("first-a", at(0), 1, store.ConflictIgnore),
			st.heartRate("second", at(1), 1, store.ConflictIgnore),
			st.heartRate("first-b", at(0), 1, store.ConflictIgnore),
			st.heartRate("to", at(4), 1, store.ConflictIgnore),
			stood,
		)
		st.mustUpsert(ctx, t, st.other.ID, st.foreignHeartRate("foreign", at(1), 1))

		query := store.SamplesQuery{TypeID: st.heart.ID, From: at(0), To: at(4), Limit: 2}

		var keys []string

		for range 3 {
			page, err := st.store.Samples().List(ctx, st.user.ID, query)
			require.NoError(t, err)
			require.LessOrEqual(t, len(page), 2)

			for _, sample := range page {
				require.Equal(t, st.user.ID, sample.UserID)
				keys = append(keys, string(sample.NaturalKey))
			}

			if len(page) > 0 {
				query.After = page[len(page)-1].Cursor()
			}
		}

		require.Equal(t, []string{"first-a", "first-b", "second", "third"}, keys)
	})

	// Given a limit below 1 or a range whose end is not after its start, then List answers
	// ErrInvalid.
	t.Run("ListRefusesAnInvalidQuery", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		for _, query := range []store.SamplesQuery{
			{TypeID: st.heart.ID, From: samplesTime, To: samplesTime.Add(time.Hour), Limit: 0},
			{TypeID: st.heart.ID, From: samplesTime, To: samplesTime, Limit: 10},
		} {
			_, err := st.store.Samples().List(ctx, st.user.ID, query)
			require.ErrorIs(t, err, store.ErrInvalid)
		}
	})

	// Given samples of a user of two types, before, in and at the end of a range, and samples of
	// another user, when Count counts a type and the range, then it counts the samples of that user
	// and type that start in it, as List lists them.
	t.Run("CountCountsTheSamplesOfTheUserTypeAndRange", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		at := func(hours int) time.Time { return samplesTime.Add(time.Duration(hours) * time.Hour) }

		st.mustUpsert(ctx, t, st.user.ID,
			st.heartRate("before", at(-1), 1, store.ConflictIgnore),
			st.heartRate("first-a", at(0), 1, store.ConflictIgnore),
			st.heartRate("first-b", at(0), 1, store.ConflictIgnore),
			st.heartRate("third", at(3), 1, store.ConflictIgnore),
			st.heartRate("to", at(4), 1, store.ConflictIgnore),
			st.standHour(at(2)),
		)
		st.mustUpsert(ctx, t, st.other.ID, st.foreignHeartRate("foreign", at(1), 1))

		got, err := st.store.Samples().Count(ctx, st.user.ID, st.heart.ID, at(0), at(4))
		require.NoError(t, err)
		require.Equal(t, int64(3), got)

		got, err = st.store.Samples().Count(ctx, st.other.ID, st.standing.ID, at(0), at(4))
		require.NoError(t, err)
		require.Zero(t, got)
	})

	// Given a range whose end is not after its start, then Count answers ErrInvalid.
	t.Run("CountRefusesAnInvalidRange", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)

		_, err := st.store.Samples().Count(t.Context(), st.user.ID, st.heart.ID, samplesTime, samplesTime)
		require.ErrorIs(t, err, store.ErrInvalid)
	})
}

// runSamplesDelete runs the cases of DeleteByUser.
func runSamplesDelete(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given three samples of two types of a user, and a sample of another user, when DeleteByUser
	// runs with a limit of two, then each call removes at most two rows, the samples first and then
	// the data availability and the sample counts of the sources, and the other user keeps theirs.
	t.Run("DeleteByUserRemovesTheSamplesThenTheStatsInBatches", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		stood := st.standHour(samplesTime)

		st.mustUpsert(ctx, t, st.user.ID,
			st.heartRate("a", samplesTime, 1, store.ConflictIgnore),
			st.heartRate("b", samplesTime, 1, store.ConflictIgnore),
			stood,
		)
		st.mustUpsert(ctx, t, st.other.ID, st.foreignHeartRate("a", samplesTime, 1))

		var removed []int64

		for {
			deleted, err := st.store.Samples().DeleteByUser(ctx, st.user.ID, 2)
			require.NoError(t, err)

			removed = append(removed, deleted)

			if deleted < 2 {
				break
			}

			if len(removed) == 1 {
				require.Len(t, st.mustStats(ctx, t, st.user.ID), 2, "the stats stay while samples are left")
			}
		}

		require.Equal(t, []int64{2, 2, 2, 0}, removed, "three samples, two stats rows and one source count")
		require.Empty(t, st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10))
		require.Empty(t, st.mustListAll(ctx, t, st.user.ID, st.standing.ID, 10))
		require.Empty(t, st.mustStats(ctx, t, st.user.ID))
		require.Empty(t, st.mustSampleCounts(ctx, t, st.user.ID))

		require.Len(t, st.mustListAll(ctx, t, st.other.ID, st.heart.ID, 10), 1)
		require.Len(t, st.mustStats(ctx, t, st.other.ID), 1)
		require.Equal(t, map[int64]int64{st.foreign.ID: 1}, st.mustSampleCounts(ctx, t, st.other.ID))

		_, err := st.store.Samples().DeleteByUser(ctx, st.user.ID, 0)
		require.ErrorIs(t, err, store.ErrInvalid)
	})
}

// runSamplesDeleteByKey runs the cases of DeleteByKey.
func runSamplesDeleteByKey(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given three heart rate samples of a user, when DeleteByKey removes them one by one, then each
	// call returns the sample it removed, and the data availability follows: its first and last
	// start move to those of the samples left, and it is gone with the last sample.
	t.Run("DeleteByKeyRemovesTheSampleAndUpdatesTheStats", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		early := st.heartRate("early", samplesTime.Add(-time.Hour), 60, store.ConflictUpdateIfChanged)
		middle := st.heartRate("middle", samplesTime, 61, store.ConflictUpdateIfChanged)
		late := st.heartRate("late", samplesTime.Add(time.Hour), 62, store.ConflictUpdateIfChanged)
		early.UUID = "6F1C2B9E-3D4A-4E0B-9C59-1A2B3C4D5E6F"

		st.mustUpsert(ctx, t, st.user.ID, early, middle, late)
		listed := st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10)
		require.Len(t, listed, 3)

		got, err := st.store.Samples().DeleteByKey(ctx, st.user.ID, []byte("early"))
		require.NoError(t, err)
		require.Equal(t, stored(early, st.user.ID, listed[0].ID), got)
		require.Equal(t, []store.Sample{listed[1], listed[2]}, st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10))
		require.Equal(t, []store.SampleStats{
			{TypeID: st.heart.ID, FirstAt: samplesUTC, LastAt: samplesUTC.Add(time.Hour), Count: 2},
		}, st.mustStats(ctx, t, st.user.ID))

		_, err = st.store.Samples().DeleteByKey(ctx, st.user.ID, []byte("late"))
		require.NoError(t, err)
		require.Equal(t, []store.SampleStats{
			{TypeID: st.heart.ID, FirstAt: samplesUTC, LastAt: samplesUTC, Count: 1},
		}, st.mustStats(ctx, t, st.user.ID))

		_, err = st.store.Samples().DeleteByKey(ctx, st.user.ID, []byte("middle"))
		require.NoError(t, err)
		require.Empty(t, st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10))
		require.Empty(t, st.mustStats(ctx, t, st.user.ID))
	})

	// Given a key that no sample of the user has, when DeleteByKey runs, then it returns
	// ErrNotFound and removes nothing.
	t.Run("DeleteByKeyOfAnUnknownKeyReturnsNotFound", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		st.mustUpsert(ctx, t, st.user.ID, st.heartRate("a", samplesTime, 60, store.ConflictIgnore))

		_, err := st.store.Samples().DeleteByKey(ctx, st.user.ID, []byte("b"))
		require.ErrorIs(t, err, store.ErrNotFound)
		require.Len(t, st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10), 1)
		require.Len(t, st.mustStats(ctx, t, st.user.ID), 1)
	})

	// Given a sample of another user, when the user deletes its key, then nothing of the other user
	// is removed: the user's own sample of that key goes, and a key that only the other user has
	// returns ErrNotFound.
	t.Run("DeleteByKeyNeverRemovesASampleOfAnotherUser", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		st.mustUpsert(ctx, t, st.user.ID, st.heartRate("shared", samplesTime, 60, store.ConflictIgnore))
		st.mustUpsert(ctx, t, st.other.ID,
			st.foreignHeartRate("shared", samplesTime, 70),
			st.foreignHeartRate("theirs", samplesTime.Add(time.Hour), 71),
		)

		_, err := st.store.Samples().DeleteByKey(ctx, st.user.ID, []byte("theirs"))
		require.ErrorIs(t, err, store.ErrNotFound)

		got, err := st.store.Samples().DeleteByKey(ctx, st.user.ID, []byte("shared"))
		require.NoError(t, err)
		require.Equal(t, st.user.ID, got.UserID)

		require.Len(t, st.mustListAll(ctx, t, st.other.ID, st.heart.ID, 10), 2)
		require.Equal(t, []store.SampleStats{
			{TypeID: st.heart.ID, FirstAt: samplesUTC, LastAt: samplesUTC.Add(time.Hour), Count: 2},
		}, st.mustStats(ctx, t, st.other.ID))
	})
}

// runSamplesListOverlapping runs the cases of the samples read for the aggregates of a range.
func runSamplesListOverlapping(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given samples that start in a range, overlap it, start before it by more than any other, touch
	// it or lie outside it, then ListOverlapping returns those that start in it or overlap it,
	// sorted by start then id, and never the samples of another type or user.
	t.Run("ListOverlappingReturnsTheSamplesThatStartInOrOverlapARange", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()
		from, to := samplesUTC, samplesUTC.Add(time.Hour)

		long := st.heartRate("long", from.Add(-40*24*time.Hour), 1, store.ConflictIgnore)
		long.End = from.Add(time.Minute)

		touching := st.heartRate("touching", from.Add(-time.Minute), 2, store.ConflictIgnore)
		instant := st.heartRate("instant", from, 3, store.ConflictIgnore)
		instant.End = from
		inside := st.heartRate("inside", from.Add(30*time.Minute), 4, store.ConflictIgnore)
		sameStart := st.heartRate("same start", from.Add(30*time.Minute), 5, store.ConflictIgnore)
		ending := st.heartRate("ending", to, 6, store.ConflictIgnore)
		ending.End = to
		before := st.heartRate("before", from.Add(-time.Hour), 7, store.ConflictIgnore)

		st.mustUpsert(ctx, t, st.user.ID, inside, long, touching, instant, sameStart, ending, before, st.standHour(from))
		st.mustUpsert(ctx, t, st.other.ID, st.foreignHeartRate("foreign", from, 8))

		got, err := st.store.Samples().ListOverlapping(ctx, st.user.ID, st.heart.ID, from, to)
		require.NoError(t, err)

		values := make([]float64, 0, len(got))
		for _, sample := range got {
			require.Equal(t, st.user.ID, sample.UserID)
			values = append(values, sample.Value)
		}

		require.Equal(t, []float64{1, 3, 4, 5}, values)
		require.Less(t, got[2].ID, got[3].ID)
	})

	// Given a range whose end is not after its start, then ListOverlapping returns store.ErrInvalid.
	t.Run("ListOverlappingRefusesAnEmptyRange", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)

		_, err := st.store.Samples().ListOverlapping(t.Context(), st.user.ID, st.heart.ID, samplesUTC, samplesUTC)
		require.ErrorIs(t, err, store.ErrInvalid)
	})
}

// runSamplesOfSourcesAndTypes runs the cases of the sources that have samples of a type, and of the
// types that a source has samples of.
func runSamplesOfSourcesAndTypes(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given samples of the watch of both types, of the phone of one type, and of another user, then
	// SourcesOfType returns the sources of the user with samples of a type and TypesOfSource the
	// types a source has samples of, both sorted by id. A removed last sample leaves them, and a
	// source of another user or a user without samples gives an empty list.
	t.Run("SourcesOfTypeAndTypesOfSourceFollowTheSamples", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		onPhone := st.heartRate("phone", samplesTime, 60, store.ConflictIgnore)
		onPhone.SourceID = st.phone.ID

		st.mustUpsert(ctx, t, st.user.ID, st.heartRate("watch", samplesTime, 61, store.ConflictIgnore), onPhone,
			st.standHour(samplesTime))
		st.mustUpsert(ctx, t, st.other.ID, st.foreignHeartRate("foreign", samplesTime, 62))

		sources := func(userID, typeID int64) []int64 {
			got, err := st.store.Samples().SourcesOfType(ctx, userID, typeID)
			require.NoError(t, err)

			return got
		}

		types := func(sourceID int64) []int64 {
			got, err := st.store.Samples().TypesOfSource(ctx, st.user.ID, sourceID)
			require.NoError(t, err)

			return got
		}

		require.Equal(t, []int64{st.source.ID, st.phone.ID}, sources(st.user.ID, st.heart.ID))
		require.Equal(t, []int64{st.source.ID}, sources(st.user.ID, st.standing.ID))
		require.Equal(t, []int64{st.heart.ID, st.standing.ID}, types(st.source.ID))
		require.Equal(t, []int64{st.heart.ID}, types(st.phone.ID))
		require.Empty(t, types(st.foreign.ID), "the source of another user")

		_, err := st.store.Samples().DeleteByKey(ctx, st.user.ID, []byte("phone"))
		require.NoError(t, err)

		require.Equal(t, []int64{st.source.ID}, sources(st.user.ID, st.heart.ID))
		require.Empty(t, types(st.phone.ID))

		lonely := mustCreateUser(ctx, t, st.store.Users(), newUser("eden", "eden@example.com"))
		require.Empty(t, sources(lonely.ID, st.heart.ID))
	})
}

// runSamplesMoveSource runs the cases of the samples that a merge of sources moves.
func runSamplesMoveSource(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given samples of the watch and of the phone of a user, and of another user, then ListOfSource
	// returns at most limit samples of a source of the user, by type then id, none for the source of
	// another user, and refuses a limit below 1.
	t.Run("ListOfSourceReturnsTheSamplesOfASourceByTypeThenID", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		onPhone := st.heartRate("phone", samplesTime, 60, store.ConflictIgnore)
		onPhone.SourceID = st.phone.ID

		st.mustUpsert(ctx, t, st.user.ID,
			st.heartRate("late", samplesTime.Add(time.Hour), 61, store.ConflictIgnore),
			onPhone,
			st.heartRate("early", samplesTime.Add(-time.Hour), 62, store.ConflictIgnore),
			st.standHour(samplesTime),
		)
		st.mustUpsert(ctx, t, st.other.ID, st.foreignHeartRate("foreign", samplesTime, 63))

		list := func(userID, sourceID int64, limit int) []store.Sample {
			got, err := st.store.Samples().ListOfSource(ctx, userID, sourceID, limit)
			require.NoError(t, err)

			return got
		}

		all := list(st.user.ID, st.source.ID, 10)
		require.Equal(t, []string{"late", "early", "stood"}, sampleKeys(all))
		require.Equal(t, all[:2], list(st.user.ID, st.source.ID, 2))
		require.Equal(t, []string{"phone"}, sampleKeys(list(st.user.ID, st.phone.ID, 10)))
		require.Empty(t, list(st.user.ID, st.foreign.ID, 10), "the source of another user")

		_, err := st.store.Samples().ListOfSource(ctx, st.user.ID, st.source.ID, 0)
		require.ErrorIs(t, err, store.ErrInvalid)
	})

	// Given samples of the phone and a sample of the watch, when MoveSource moves the samples of the
	// phone to the watch, then a sample whose new key is free moves with it, and a sample whose new
	// key the user has stored, the sample of the watch or a sample moved before in the same call, is
	// removed and returned as it was. The data availability narrows to the samples left, and the
	// sample counts follow the samples.
	t.Run("MoveSourceMovesTheSamplesAndRemovesThoseWhoseKeyIsStored", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		onPhone := func(key string, start time.Time) store.NewSample {
			sample := st.heartRate(key, start, 60, store.ConflictIgnore)
			sample.SourceID = st.phone.ID

			return sample
		}

		st.mustUpsert(ctx, t, st.user.ID,
			st.heartRate("watch", samplesTime, 61, store.ConflictIgnore),
			onPhone("first", samplesTime.Add(-time.Hour)),
			onPhone("second", samplesTime.Add(2*time.Hour)),
			onPhone("third", samplesTime.Add(time.Hour)),
		)

		phone, err := st.store.Samples().ListOfSource(ctx, st.user.ID, st.phone.ID, 10)
		require.NoError(t, err)
		require.Len(t, phone, 3)

		removed, err := st.store.Samples().MoveSource(ctx, st.user.ID, st.phone.ID, st.source.ID, []store.Move{
			{ID: phone[0].ID, NaturalKey: []byte("first moved")},
			{ID: phone[1].ID, NaturalKey: []byte("watch")},
			{ID: phone[2].ID, NaturalKey: []byte("first moved")},
		})
		require.NoError(t, err)
		require.Equal(t, []store.Sample{phone[1], phone[2]}, removed)

		listed := st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10)
		require.Equal(t, []string{"first moved", "watch"}, sampleKeys(listed))

		moved := phone[0]
		moved.SourceID, moved.NaturalKey = st.source.ID, []byte("first moved")
		require.Equal(t, moved, listed[0])

		require.Equal(t, []store.SampleStats{
			{TypeID: st.heart.ID, FirstAt: samplesUTC.Add(-time.Hour), LastAt: samplesUTC, Count: 2},
		}, st.mustStats(ctx, t, st.user.ID))
		require.Equal(t, st.statsOfTable(ctx, t, st.user.ID), st.mustStats(ctx, t, st.user.ID))
		require.Equal(t, map[int64]int64{st.source.ID: 2}, st.mustSampleCounts(ctx, t, st.user.ID))
		require.Equal(t, st.sourceCountsOfTable(ctx, t, st.user.ID), st.mustSampleCounts(ctx, t, st.user.ID))
	})

	// Given a target that the user does not have, an empty key, or a sample that is not of the
	// source moved from, of the user or of another user, then MoveSource refuses the call and writes
	// nothing of it.
	t.Run("MoveSourceRefusesUnknownTargetsAndSamples", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		onPhone := st.heartRate("phone", samplesTime, 60, store.ConflictIgnore)
		onPhone.SourceID = st.phone.ID

		st.mustUpsert(ctx, t, st.user.ID, onPhone, st.heartRate("watch", samplesTime, 61, store.ConflictIgnore))
		st.mustUpsert(ctx, t, st.other.ID, st.foreignHeartRate("foreign", samplesTime, 62))

		before := st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10)
		phone, watch := before[0], before[1]
		foreign := st.mustListAll(ctx, t, st.other.ID, st.heart.ID, 10)[0]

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
			{"SampleOfAnotherSource", st.source.ID, []store.Move{valid, {ID: watch.ID, NaturalKey: []byte("w")}}, store.ErrNotFound},
			{"SampleOfAnotherUser", st.source.ID, []store.Move{valid, {ID: foreign.ID, NaturalKey: []byte("f")}}, store.ErrNotFound},
		} {
			t.Run(tc.name, func(t *testing.T) {
				_, err := st.store.Samples().MoveSource(ctx, st.user.ID, st.phone.ID, tc.target, tc.moves)
				require.ErrorIs(t, err, tc.want)
			})
		}

		require.Equal(t, before, st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10))
		require.Equal(t, map[int64]int64{st.source.ID: 1, st.phone.ID: 1}, st.mustSampleCounts(ctx, t, st.user.ID))
	})
}

// scopeSamples stores, for the user of st, heart rates of the watch keyed a, b and c an hour apart
// from samplesTime, a heart rate of the phone keyed d and a stand hour of the watch keyed e at the
// time of b, and a heart rate of the other user at that time, and returns the samples of the user
// by key, as stored.
func (st samplesTest) scopeSamples(ctx context.Context, t *testing.T) map[string]store.Sample {
	t.Helper()

	onPhone := st.heartRate("d", samplesTime.Add(time.Hour), 63, store.ConflictIgnore)
	onPhone.SourceID = st.phone.ID

	stood := st.standHour(samplesTime.Add(time.Hour))
	stood.NaturalKey = []byte("e")

	st.mustUpsert(ctx, t, st.user.ID,
		st.heartRate("a", samplesTime, 60, store.ConflictIgnore),
		st.heartRate("b", samplesTime.Add(time.Hour), 61, store.ConflictIgnore),
		st.heartRate("c", samplesTime.Add(2*time.Hour), 62, store.ConflictIgnore),
		onPhone,
		stood,
	)
	st.mustUpsert(ctx, t, st.other.ID, st.foreignHeartRate("a", samplesTime.Add(time.Hour), 70))

	byKey := map[string]store.Sample{}

	for _, typeID := range []int64{st.heart.ID, st.standing.ID} {
		for _, sample := range st.mustListAll(ctx, t, st.user.ID, typeID, 10) {
			byKey[string(sample.NaturalKey)] = sample
		}
	}

	return byKey
}

// mustUserSampleKeys returns the natural keys of every sample of userID, sorted.
func (st samplesTest) mustUserSampleKeys(ctx context.Context, t *testing.T, userID int64) []string {
	t.Helper()

	var keys []string

	for _, typeID := range []int64{st.heart.ID, st.standing.ID} {
		keys = append(keys, sampleKeys(st.mustListAll(ctx, t, userID, typeID, 10))...)
	}

	slices.Sort(keys)

	return keys
}

// runSamplesDeleteByScope runs the cases of the samples that a deletion of a scope removes (FR-1
// and FR-7 of Deletion and block rules).
func runSamplesDeleteByScope(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	hour := func(n int) time.Time { return samplesTime.Add(time.Duration(n) * time.Hour) }

	// Given samples of two sources and two types of a user, and a sample of another user, when
	// DeleteByScope runs with a limit of two until a call removes fewer, each call after the cursor
	// that the previous one returned, then each call removes at most two samples that the scope
	// matches and returns them as they were, sorted by id: a record that starts at From is removed,
	// and one that starts at To stays. After each call, the data availability and the sample counts
	// of the sources are those of the samples left, a type without samples left having none, and the
	// other user keeps their sample.
	for _, tc := range []struct {
		name  string
		scope func(st samplesTest) store.Scope
		want  []string
	}{
		{"SourceAndType", func(st samplesTest) store.Scope {
			return store.Scope{SourceID: st.source.ID, TypeID: st.heart.ID}
		}, []string{"a", "b", "c"}},
		{"Type", func(st samplesTest) store.Scope {
			return store.Scope{TypeID: st.heart.ID}
		}, []string{"a", "b", "c", "d"}},
		{"Source", func(st samplesTest) store.Scope {
			return store.Scope{SourceID: st.source.ID}
		}, []string{"a", "b", "c", "e"}},
		{"SourceAndTypeInARange", func(st samplesTest) store.Scope {
			return store.Scope{SourceID: st.source.ID, TypeID: st.heart.ID, From: hour(1), To: hour(2)}
		}, []string{"b"}},
		{"TypeInARange", func(st samplesTest) store.Scope {
			return store.Scope{TypeID: st.heart.ID, From: hour(1), To: hour(2)}
		}, []string{"b", "d"}},
		{"TypeFrom", func(st samplesTest) store.Scope {
			return store.Scope{TypeID: st.heart.ID, From: hour(1)}
		}, []string{"b", "c", "d"}},
		{"SourceUntil", func(st samplesTest) store.Scope {
			return store.Scope{SourceID: st.source.ID, To: hour(1)}
		}, []string{"a"}},
		{"SourceInARange", func(st samplesTest) store.Scope {
			return store.Scope{SourceID: st.source.ID, From: hour(1), To: hour(2)}
		}, []string{"b", "e"}},
	} {
		t.Run("DeleteByScopeRemovesTheSamplesOfThe"+tc.name+"InBatches", func(t *testing.T) {
			t.Parallel()

			st := newSamplesTest(t, newStore)
			ctx := t.Context()

			byKey := st.scopeSamples(ctx, t)
			all := st.mustUserSampleKeys(ctx, t, st.user.ID)

			var (
				removed []string
				after   store.ScopeCursor
			)

			for {
				got, next, err := st.store.Samples().DeleteByScope(ctx, st.user.ID, tc.scope(st), after, 2)
				require.NoError(t, err)

				after = next
				require.LessOrEqual(t, len(got), 2)
				require.True(t, slices.IsSortedFunc(got, func(a, b store.Sample) int { return cmp.Compare(a.ID, b.ID) }))

				for _, sample := range got {
					require.Equal(t, byKey[string(sample.NaturalKey)], sample)
					removed = append(removed, string(sample.NaturalKey))
				}

				for _, user := range []int64{st.user.ID, st.other.ID} {
					require.Equal(t, st.statsOfTable(ctx, t, user), st.mustStats(ctx, t, user))
					require.Equal(t, st.sourceCountsOfTable(ctx, t, user), st.mustSampleCounts(ctx, t, user))
				}

				if len(got) < 2 {
					break
				}
			}

			require.ElementsMatch(t, tc.want, removed)

			left := slices.DeleteFunc(slices.Clone(all), func(key string) bool { return slices.Contains(tc.want, key) })
			require.Equal(t, left, st.mustUserSampleKeys(ctx, t, st.user.ID))
			require.Equal(t, []string{"a"}, st.mustUserSampleKeys(ctx, t, st.other.ID))
		})
	}

	// Given samples of two sources and two types of a user, when DeleteByScope runs for a scope with
	// a source after a cursor, then it removes only the samples of the scope after it, by type then
	// id, and returns the cursor of the last sample it removed in that order, or the cursor it was
	// given when it removes none. A scope without source reads only the samples it removes: it
	// ignores the cursor and returns the zero cursor.
	t.Run("DeleteByScopeRemovesTheSamplesAfterTheCursor", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		byKey := st.scopeSamples(ctx, t)
		require.Less(t, st.heart.ID, st.standing.ID, "heart rates come first in the order of a source")

		errRollback := errors.New("roll back")

		cursorOf := func(key string) store.ScopeCursor {
			return store.ScopeCursor{TypeID: byKey[key].TypeID, ID: byKey[key].ID}
		}

		for _, tc := range []struct {
			name    string
			scope   store.Scope
			after   store.ScopeCursor
			want    []string
			wantEnd store.ScopeCursor
		}{
			{"SourceAndTypeAfterA", store.Scope{SourceID: st.source.ID, TypeID: st.heart.ID}, cursorOf("a"), []string{"b", "c"}, cursorOf("c")},
			{"SourceAfterTheLastHeartRate", store.Scope{SourceID: st.source.ID}, cursorOf("c"), []string{"e"}, cursorOf("e")},
			{"SourceInARangeAfterB", store.Scope{SourceID: st.source.ID, From: hour(1), To: hour(2)}, cursorOf("b"), []string{"e"}, cursorOf("e")},
			{"SourceAfterE", store.Scope{SourceID: st.source.ID}, cursorOf("e"), nil, cursorOf("e")},
			{"TypeIgnoresTheCursor", store.Scope{TypeID: st.heart.ID}, cursorOf("c"), []string{"a", "b", "c", "d"}, store.ScopeCursor{}},
		} {
			t.Run(tc.name, func(t *testing.T) {
				t.Parallel()

				var (
					got []store.Sample
					end store.ScopeCursor
				)

				// Each case rolls back, so that each case finds every sample.
				err := st.store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
					var err error

					got, end, err = tx.Samples().DeleteByScope(ctx, st.user.ID, tc.scope, tc.after, 10)
					if err != nil {
						return err
					}

					return errRollback
				})
				require.ErrorIs(t, err, errRollback)
				require.ElementsMatch(t, tc.want, sampleKeys(got))
				require.Equal(t, tc.wantEnd, end)
			})
		}
	})

	// Given samples of a user, when DeleteByScope runs for a source or a type that does not exist, a
	// source of another user, or a range without samples, then it returns no sample and removes
	// nothing.
	t.Run("DeleteByScopeOfAScopeThatMatchesNothingRemovesNothing", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		st.scopeSamples(ctx, t)
		all := st.mustUserSampleKeys(ctx, t, st.user.ID)
		stats := st.mustStats(ctx, t, st.user.ID)

		for _, scope := range []store.Scope{
			{SourceID: st.foreign.ID + 1000},
			{TypeID: st.standing.ID + 1000},
			{SourceID: st.foreign.ID},
			{SourceID: st.phone.ID, TypeID: st.standing.ID},
			{TypeID: st.heart.ID, From: hour(3)},
		} {
			got, _, err := st.store.Samples().DeleteByScope(ctx, st.user.ID, scope, store.ScopeCursor{}, 10)
			require.NoError(t, err)
			require.Empty(t, got, "scope %+v", scope)
		}

		require.Equal(t, all, st.mustUserSampleKeys(ctx, t, st.user.ID))
		require.Equal(t, stats, st.mustStats(ctx, t, st.user.ID))
	})

	// Given a limit below 1, a scope without source and type, or a To that is not after From, then
	// DeleteByScope returns ErrInvalid and removes nothing.
	t.Run("DeleteByScopeRefusesAnInvalidScope", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		st.scopeSamples(ctx, t)
		all := st.mustUserSampleKeys(ctx, t, st.user.ID)

		for _, tc := range []struct {
			name  string
			scope store.Scope
			limit int
		}{
			{"LimitBelowOne", store.Scope{TypeID: st.heart.ID}, 0},
			{"NoSourceAndType", store.Scope{From: hour(0), To: hour(3)}, 10},
			{"EmptyRange", store.Scope{TypeID: st.heart.ID, From: hour(1), To: hour(1)}, 10},
			{"ToBeforeFrom", store.Scope{TypeID: st.heart.ID, From: hour(2), To: hour(1)}, 10},
		} {
			_, _, err := st.store.Samples().DeleteByScope(ctx, st.user.ID, tc.scope, store.ScopeCursor{}, tc.limit)
			require.ErrorIs(t, err, store.ErrInvalid, tc.name)
		}

		require.Equal(t, all, st.mustUserSampleKeys(ctx, t, st.user.ID))
	})
}

// sampleKeys returns the natural keys of samples, as strings.
func sampleKeys(samples []store.Sample) []string {
	keys := make([]string, 0, len(samples))
	for _, sample := range samples {
		keys = append(keys, string(sample.NaturalKey))
	}

	return keys
}

// scopeExtent returns the extent of the samples of byKey of keys: their number, the first start and
// the last end, or the zero extent for no key.
func scopeExtent(byKey map[string]store.Sample, keys ...string) store.Extent {
	var extent store.Extent

	for _, key := range keys {
		sample := byKey[key]

		if extent.Count == 0 || sample.Start.Before(extent.Start) {
			extent.Start = sample.Start
		}

		if extent.Count == 0 || sample.End.After(extent.End) {
			extent.End = sample.End
		}

		extent.Count++
	}

	return extent
}

// mustForeignSampleID returns the id of the sample of the other user of st that scopeSamples stores.
func (st samplesTest) mustForeignSampleID(ctx context.Context, t *testing.T) int64 {
	t.Helper()

	foreign := st.mustListAll(ctx, t, st.other.ID, st.heart.ID, 10)
	require.Len(t, foreign, 1)

	return foreign[0].ID
}

// runSamplesDeleteByIDs runs the cases of the samples that a deletion of records removes (FR-1 of
// Deletion and block rules).
func runSamplesDeleteByIDs(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given samples of a user and a sample of another user, when DeleteByIDs runs with ids of the
	// user, one listed twice, the id of the sample of the other user and an id of no sample, then it
	// removes the samples of the user among the ids and returns them once each as they were, sorted
	// by id, skipping the other ids. The data availability and the sample counts of the sources are
	// those of the samples left, and the other user keeps their sample. A second call removes
	// nothing.
	t.Run("DeleteByIDsRemovesTheSamplesOfTheUserAmongTheIDs", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		byKey := st.scopeSamples(ctx, t)
		ids := []int64{byKey["e"].ID, byKey["a"].ID, byKey["e"].ID, st.mustForeignSampleID(ctx, t), byKey["e"].ID + 1000}

		got, err := st.store.Samples().DeleteByIDs(ctx, st.user.ID, ids)
		require.NoError(t, err)
		require.Equal(t, []store.Sample{byKey["a"], byKey["e"]}, got)

		require.Equal(t, []string{"b", "c", "d"}, st.mustUserSampleKeys(ctx, t, st.user.ID))
		require.Equal(t, []string{"a"}, st.mustUserSampleKeys(ctx, t, st.other.ID))

		for _, user := range []int64{st.user.ID, st.other.ID} {
			require.Equal(t, st.statsOfTable(ctx, t, user), st.mustStats(ctx, t, user))
			require.Equal(t, st.sourceCountsOfTable(ctx, t, user), st.mustSampleCounts(ctx, t, user))
		}

		got, err = st.store.Samples().DeleteByIDs(ctx, st.user.ID, ids)
		require.NoError(t, err)
		require.Empty(t, got)

		got, err = st.store.Samples().DeleteByIDs(ctx, st.user.ID, nil)
		require.NoError(t, err)
		require.Empty(t, got)
	})

	// Given more ids than one query binds, an id of the user listed first and last among ids of no
	// sample, when DeleteByIDs runs, then it removes the sample once and returns it once.
	t.Run("DeleteByIDsOfManyIDsRemovesEachSampleOnce", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		byKey := st.scopeSamples(ctx, t)
		ids := manyIDs(byKey["b"].ID, byKey["e"].ID+1000)

		got, err := st.store.Samples().DeleteByIDs(ctx, st.user.ID, ids)
		require.NoError(t, err)
		require.Equal(t, []store.Sample{byKey["b"]}, got)
		require.Equal(t, st.statsOfTable(ctx, t, st.user.ID), st.mustStats(ctx, t, st.user.ID))
		require.Equal(t, st.sourceCountsOfTable(ctx, t, st.user.ID), st.mustSampleCounts(ctx, t, st.user.ID))
	})
}

// manyIDs returns 5,000 ids: id, first and last, and ids of no record from unknown on.
func manyIDs(id, unknown int64) []int64 {
	ids := []int64{id}
	for i := range int64(4998) {
		ids = append(ids, unknown+i)
	}

	return append(ids, id)
}

// runSamplesExtent runs the cases of what a deletion would remove of the samples, which its preview
// shows (FR-2 of Deletion and block rules).
func runSamplesExtent(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	hour := func(n int) time.Time { return samplesTime.Add(time.Duration(n) * time.Hour) }

	// Given samples of a user, one starting first and ending last, and a sample of another user, when
	// ExtentOfIDs runs with ids of the user, one listed twice, the id of the sample of the other user
	// and an id of no sample, then it counts the samples of the user among the ids once each, with
	// the first start and the last end, and removes nothing. Without a sample, it is the zero extent.
	t.Run("ExtentOfIDsCountsTheSamplesOfTheUserAmongTheIDs", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		byKey := st.scopeSamples(ctx, t)

		long := st.heartRate("long", hour(-1), 58, store.ConflictIgnore)
		long.End = hour(5)
		st.mustUpsert(ctx, t, st.user.ID, long)

		for _, sample := range st.mustListAll(ctx, t, st.user.ID, st.heart.ID, 10) {
			byKey[string(sample.NaturalKey)] = sample
		}

		all := st.mustUserSampleKeys(ctx, t, st.user.ID)
		foreign := st.mustForeignSampleID(ctx, t)

		for _, tc := range []struct {
			name string
			ids  []int64
			want store.Extent
		}{
			{"Some", []int64{byKey["c"].ID, byKey["b"].ID, byKey["c"].ID, foreign, byKey["e"].ID + 1000}, scopeExtent(byKey, "b", "c")},
			{"FirstStartAndLastEnd", []int64{byKey["c"].ID, byKey["long"].ID}, scopeExtent(byKey, "c", "long")},
			{"Many", manyIDs(byKey["d"].ID, byKey["e"].ID+1000), scopeExtent(byKey, "d")},
			{"None", []int64{foreign, byKey["e"].ID + 1000}, store.Extent{}},
			{"Empty", nil, store.Extent{}},
		} {
			got, err := st.store.Samples().ExtentOfIDs(ctx, st.user.ID, tc.ids)
			require.NoError(t, err, tc.name)
			require.Equal(t, tc.want, got, tc.name)
		}

		require.True(t, byKey["long"].End.After(byKey["c"].End), "the long sample ends last")
		require.Equal(t, all, st.mustUserSampleKeys(ctx, t, st.user.ID))
	})

	// Given samples of two sources and two types of a user, and a sample of another user, when
	// ExtentOfScope runs, then it counts the samples that the scope matches, those that DeleteByScope
	// removes, with the first start and the last end, and removes nothing. A scope that matches
	// nothing, a source of another user or a source or type that does not exist included, gives the
	// zero extent.
	t.Run("ExtentOfScopeCountsTheSamplesThatTheScopeMatches", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)
		ctx := t.Context()

		byKey := st.scopeSamples(ctx, t)
		all := st.mustUserSampleKeys(ctx, t, st.user.ID)

		for _, tc := range []struct {
			name  string
			scope store.Scope
			want  store.Extent
		}{
			{"SourceAndType", store.Scope{SourceID: st.source.ID, TypeID: st.heart.ID}, scopeExtent(byKey, "a", "b", "c")},
			{"Type", store.Scope{TypeID: st.heart.ID}, scopeExtent(byKey, "a", "b", "c", "d")},
			{"Source", store.Scope{SourceID: st.source.ID}, scopeExtent(byKey, "a", "b", "c", "e")},
			{"TypeInARange", store.Scope{TypeID: st.heart.ID, From: hour(1), To: hour(2)}, scopeExtent(byKey, "b", "d")},
			{"SourceUntil", store.Scope{SourceID: st.source.ID, To: hour(1)}, scopeExtent(byKey, "a")},
			{"SourceAndTypeFrom", store.Scope{SourceID: st.source.ID, TypeID: st.heart.ID, From: hour(1)}, scopeExtent(byKey, "b", "c")},
			{"Nothing", store.Scope{TypeID: st.heart.ID, From: hour(3)}, store.Extent{}},
			{"SourceOfAnotherUser", store.Scope{SourceID: st.foreign.ID}, store.Extent{}},
			{"UnknownSource", store.Scope{SourceID: st.foreign.ID + 1000}, store.Extent{}},
			{"UnknownType", store.Scope{TypeID: st.standing.ID + 1000}, store.Extent{}},
		} {
			got, err := st.store.Samples().ExtentOfScope(ctx, st.user.ID, tc.scope)
			require.NoError(t, err, tc.name)
			require.Equal(t, tc.want, got, tc.name)
		}

		require.Equal(t, all, st.mustUserSampleKeys(ctx, t, st.user.ID))
	})

	// Given a scope without source and type, or a To that is not after From, then ExtentOfScope
	// returns ErrInvalid.
	t.Run("ExtentOfScopeRefusesAnInvalidScope", func(t *testing.T) {
		t.Parallel()

		st := newSamplesTest(t, newStore)

		for _, scope := range []store.Scope{
			{From: hour(0), To: hour(3)},
			{TypeID: st.heart.ID, From: hour(1), To: hour(1)},
			{TypeID: st.heart.ID, From: hour(2), To: hour(1)},
		} {
			_, err := st.store.Samples().ExtentOfScope(t.Context(), st.user.ID, scope)
			require.ErrorIs(t, err, store.ErrInvalid, "scope %+v", scope)
		}
	})
}
