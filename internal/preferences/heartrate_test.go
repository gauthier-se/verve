package preferences

import (
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
)

// heartRateToday is the date of the user in the tests of the effective heart rate values.
var heartRateToday = time.Date(2026, 12, 13, 0, 0, 0, 0, time.UTC)

// born returns the date of birth of the date YYYY-MM-DD, at midnight UTC as the profile stores it.
func born(t *testing.T, date string) *time.Time {
	t.Helper()

	dateOfBirth, err := time.Parse(time.DateOnly, date)
	require.NoError(t, err)

	return &dateOfBirth
}

// manual is a heart rate that the user set.
func manual(bpm int) *HeartRateValue {
	return &HeartRateValue{Value: bpm, Origin: HeartRateManual}
}

// estimated is a maximum heart rate of the Tanaka estimate.
func estimated(bpm int) *HeartRateValue {
	return &HeartRateValue{Value: bpm, Origin: HeartRateEstimated}
}

// Given a manual maximum, then the maximum is it with the origin manual, a date of birth or not.
// Given none and a date of birth, then it is 208 - 0.7 x age rounded to the nearest bpm, with the
// age in whole years on today, and the origin estimated. Given neither, then it is unknown
// (criterion 1).
func TestComputeHeartRate_MaxHeartRateIsTheManualOneOrTheTanakaEstimate(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name        string
		settings    store.HeartRate
		dateOfBirth string
		today       time.Time
		want        *HeartRateValue
	}{
		{"manual without a date of birth", store.HeartRate{MaxHeartRate: new(190)}, "", heartRateToday, manual(190)},
		{"manual with a date of birth", store.HeartRate{MaxHeartRate: new(190)}, "1990-06-15", heartRateToday,
			manual(190)},
		{"born 1990-06-15, 36 on 2026-12-13: 182.8", store.HeartRate{}, "1990-06-15", heartRateToday, estimated(183)},
		{"36 on their birthday: 182.8", store.HeartRate{}, "1990-12-13", heartRateToday, estimated(183)},
		{"still 35 the day before their birthday: 183.5", store.HeartRate{}, "1990-12-14", heartRateToday,
			estimated(184)},
		{"born on 29 February, still 36 on 28 February: 182.8", store.HeartRate{}, "1988-02-29",
			time.Date(2025, 2, 28, 0, 0, 0, 0, time.UTC), estimated(183)},
		{"born on 29 February, 37 on 1 March: 182.1", store.HeartRate{}, "1988-02-29",
			time.Date(2025, 3, 1, 0, 0, 0, 0, time.UTC), estimated(182)},
		{"neither", store.HeartRate{}, "", heartRateToday, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			in := heartRateInputs{settings: tc.settings, today: tc.today}
			if tc.dateOfBirth != "" {
				in.dateOfBirth = born(t, tc.dateOfBirth)
			}

			require.Equal(t, tc.want, computeHeartRate(in).MaxHeartRate)
		})
	}
}

// Given the method percent_max, or none, then each zone starts at its bound in percent of the
// maximum. Given karvonen, then each zone starts at the resting heart rate plus its bound in percent
// of the maximum minus the resting heart rate. Given custom, then the zones are its bounds. Zones are
// rounded to the nearest bpm (criterion 3).
func TestComputeHeartRate_ZonesStartAtTheBoundsOfTheMethod(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		settings store.HeartRate
		method   string
		zones    []int
	}{
		{"no method, default bounds", store.HeartRate{MaxHeartRate: new(182)},
			ZoneMethodPercentMax, []int{91, 109, 127, 146, 164}},
		{"percent_max, default bounds", store.HeartRate{MaxHeartRate: new(182), ZoneMethod: new(ZoneMethodPercentMax)},
			ZoneMethodPercentMax, []int{91, 109, 127, 146, 164}},
		{"percent_max, halves rounded up", store.HeartRate{MaxHeartRate: new(185)},
			ZoneMethodPercentMax, []int{93, 111, 130, 148, 167}},
		{"percent_max, bounds of the user", store.HeartRate{
			MaxHeartRate: new(200), ZoneMethod: new(ZoneMethodPercentMax), ZoneBounds: []int{55, 65, 75, 85, 95},
		}, ZoneMethodPercentMax, []int{110, 130, 150, 170, 190}},
		{"karvonen, the example of criterion 3", store.HeartRate{
			MaxHeartRate: new(182), RestingHeartRate: new(52), ZoneMethod: new(ZoneMethodKarvonen),
		}, ZoneMethodKarvonen, []int{117, 130, 143, 156, 169}},
		{"karvonen, bounds of the user", store.HeartRate{
			MaxHeartRate: new(190), RestingHeartRate: new(61), ZoneMethod: new(ZoneMethodKarvonen),
			ZoneBounds: []int{1, 25, 50, 75, 100},
		}, ZoneMethodKarvonen, []int{62, 93, 126, 158, 190}},
		{"custom, without a maximum", store.HeartRate{
			ZoneMethod: new(ZoneMethodCustom), ZoneBounds: []int{100, 120, 140, 160, 180},
		}, ZoneMethodCustom, []int{100, 120, 140, 160, 180}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			got := computeHeartRate(heartRateInputs{settings: tc.settings, today: heartRateToday})
			require.Equal(t, tc.method, got.ZoneMethod)
			require.Equal(t, tc.zones, got.Zones)
		})
	}
}

// Given a maximum of the Tanaka estimate, 182 at 37, a manual resting heart rate of 52 and the method
// karvonen, then the values are those of the example of the Data and API notes.
func TestComputeHeartRate_TheKarvonenZonesOfAnEstimatedMaximum(t *testing.T) {
	t.Parallel()

	got := computeHeartRate(heartRateInputs{
		settings:    store.HeartRate{RestingHeartRate: new(52), ZoneMethod: new(ZoneMethodKarvonen)},
		dateOfBirth: born(t, "1989-04-12"),
		today:       heartRateToday,
	})

	require.Equal(t, HeartRate{
		MaxHeartRate:     estimated(182),
		RestingHeartRate: manual(52),
		ZoneMethod:       ZoneMethodKarvonen,
		Zones:            []int{117, 130, 143, 156, 169},
	}, got)
}

// Given a method that needs an unknown value, such as karvonen without a resting heart rate, then
// there are no zones (criterion 4).
func TestComputeHeartRate_AMethodThatNeedsAnUnknownValueGivesNoZones(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		settings store.HeartRate
	}{
		{"no method without a maximum", store.HeartRate{RestingHeartRate: new(52)}},
		{"percent_max without a maximum", store.HeartRate{ZoneMethod: new(ZoneMethodPercentMax)}},
		{"karvonen without a resting heart rate", store.HeartRate{
			MaxHeartRate: new(182), ZoneMethod: new(ZoneMethodKarvonen),
		}},
		{"karvonen without a maximum", store.HeartRate{
			RestingHeartRate: new(52), ZoneMethod: new(ZoneMethodKarvonen),
		}},
		{"karvonen without either", store.HeartRate{ZoneMethod: new(ZoneMethodKarvonen)}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			got := computeHeartRate(heartRateInputs{settings: tc.settings, today: heartRateToday})
			require.Nil(t, got.Zones)
		})
	}
}

// heartRateNow is 10:00 UTC on 2026-12-13, the same date in UTC, and 2026-12-12 in
// America/Los_Angeles until 08:00 UTC.
var heartRateNow = time.Date(2026, 12, 13, 10, 0, 0, 0, time.UTC)

// heartRateEnv is a store with the shipped catalog, a user and another, each with a source, whose
// daily rows the tests write directly.
type heartRateEnv struct {
	store       store.Store
	user, other store.User
	sources     map[int64]store.Source
}

func newHeartRateEnv(t *testing.T) heartRateEnv {
	t.Helper()

	s, user := newTestUser(t)

	cat, err := catalog.Shipped()
	require.NoError(t, err)
	require.NoError(t, s.MetricTypes().Sync(t.Context(), cat))

	other, err := s.Users().Create(t.Context(), store.NewUser{Username: "bob", Role: store.RoleMember})
	require.NoError(t, err)

	e := heartRateEnv{store: s, user: user, other: other, sources: map[int64]store.Source{}}

	for _, u := range []store.User{user, other} {
		source, err := s.Sources().Resolve(t.Context(), u.ID, store.SourceInfo{Name: "Apple Watch"},
			store.SourceWatch, heartRateNow)
		require.NoError(t, err)

		e.sources[u.ID] = source
	}

	return e
}

// dayRow is a daily row of the local day that date names, YYYY-MM-DD, of the samples of values.
type dayRow struct {
	date   string
	values []float64
}

// day is the daily row of date of values.
func day(date string, values ...float64) dayRow {
	return dayRow{date: date, values: values}
}

// mustWriteDays writes rows as the daily rows of user and of the type of key, in the days of loc.
func (e heartRateEnv) mustWriteDays(t *testing.T, user store.User, key string, loc *time.Location, rows ...dayRow) {
	t.Helper()

	metricType, err := e.store.MetricTypes().GetByKey(t.Context(), key)
	require.NoError(t, err)

	stored := make([]store.AggregateRow, 0, len(rows))
	for _, r := range rows {
		date, err := time.ParseInLocation(time.DateOnly, r.date, loc)
		require.NoError(t, err)

		row := store.AggregateRow{
			Start: date.UTC(), Count: int64(len(r.values)), Min: new(slices.Min(r.values)),
			Max: new(slices.Max(r.values)), Last: new(r.values[len(r.values)-1]), LastAt: date.Add(time.Hour).UTC(),
			Selection: store.SelectedSource, SourceID: e.sources[user.ID].ID, Hours: 1,
		}

		for _, value := range r.values {
			row.Sum += value
		}

		stored = append(stored, row)
	}

	err = e.store.Aggregates().ReplaceDaily(t.Context(), user.ID, metricType.ID,
		time.Date(1990, 1, 1, 0, 0, 0, 0, time.UTC), time.Date(2100, 1, 1, 0, 0, 0, 0, time.UTC), stored)
	require.NoError(t, err)
}

// mustSetHeartRate stores the timezone and the heart rate settings of user, and dateOfBirth, YYYY-MM-DD
// or empty, as their date of birth.
func (e heartRateEnv) mustSetHeartRate(t *testing.T, user store.User, timezone string, settings store.HeartRate,
	dateOfBirth string,
) {
	t.Helper()

	_, err := e.store.Preferences().Set(t.Context(), user.ID, store.Preferences{Timezone: timezone, HeartRate: settings})
	require.NoError(t, err)

	if dateOfBirth == "" {
		return
	}

	_, err = e.store.Profiles().Set(t.Context(), user.ID, store.Profile{
		DateOfBirth: &store.ProfileField[time.Time]{Value: *born(t, dateOfBirth), Origin: store.ProfileUser},
	})
	require.NoError(t, err)
}

// median is a resting heart rate of the median of the daily means of the last 30 days.
func median(bpm int) *HeartRateValue {
	return &HeartRateValue{Value: bpm, Origin: HeartRateMedian}
}

// Given a manual resting heart rate, then the resting heart rate is it with the origin manual. Given
// none, then it is the median of the daily means of resting_heart_rate over the 30 days that end
// today, the mean of the two middle values for an even count, rounded to the nearest bpm, with the
// origin median, and unknown without a value in those days (criterion 2).
func TestEffectiveHeartRate_RestingHeartRateIsTheManualOneOrTheMedianOfTheLast30Days(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		settings store.HeartRate
		days     []dayRow
		want     *HeartRateValue
	}{
		{"manual", store.HeartRate{RestingHeartRate: new(48)}, []dayRow{day("2026-12-01", 50, 54)}, manual(48)},
		{"odd count, the middle mean", store.HeartRate{}, []dayRow{
			day("2026-11-20", 50, 54), day("2026-12-01", 55, 57), day("2026-12-13", 49, 51),
		}, median(52)},
		{"even count, the mean of the two middle means rounded: 51.1", store.HeartRate{}, []dayRow{
			day("2026-11-20", 60), day("2026-12-01", 50.2, 51), day("2026-12-05", 48), day("2026-12-10", 51.2, 52),
		}, median(51)},
		{"even count, halves rounded up: 51.5", store.HeartRate{}, []dayRow{
			day("2026-12-01", 51), day("2026-12-02", 52),
		}, median(52)},
		{"the first of the 30 days counts, the day before does not", store.HeartRate{}, []dayRow{
			day("2026-11-13", 40), day("2026-11-14", 60), day("2026-12-13", 50),
		}, median(55)},
		{"no value in the 30 days", store.HeartRate{}, []dayRow{day("2026-11-13", 50)}, nil},
		{"no value", store.HeartRate{}, nil, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			e := newHeartRateEnv(t)
			e.mustSetHeartRate(t, e.user, "UTC", tc.settings, "")
			e.mustWriteDays(t, e.user, "resting_heart_rate", time.UTC, tc.days...)

			got, err := EffectiveHeartRate(t.Context(), e.store, clock.NewFake(heartRateNow), e.user.ID)
			require.NoError(t, err)
			require.Equal(t, tc.want, got.RestingHeartRate)
		})
	}
}

// Given a highest daily maximum of heart_rate over the 12 months that end today, rounded to the
// nearest bpm, above the maximum, or a maximum that is unknown, then it is the suggested maximum, and
// there is none otherwise (criterion 5).
func TestEffectiveHeartRate_SuggestsTheHighestDailyMaximumOfTheLast12Months(t *testing.T) {
	t.Parallel()

	year := []dayRow{day("2026-03-01", 60, 191, 90), day("2026-12-13", 70, 180)}

	for _, tc := range []struct {
		name        string
		settings    store.HeartRate
		dateOfBirth string
		days        []dayRow
		want        *int
	}{
		{"above the manual maximum", store.HeartRate{MaxHeartRate: new(185)}, "", year, new(191)},
		{"equal to the manual maximum", store.HeartRate{MaxHeartRate: new(191)}, "", year, nil},
		{"below the manual maximum", store.HeartRate{MaxHeartRate: new(195)}, "", year, nil},
		{"above the estimated maximum, 183", store.HeartRate{}, "1990-06-15", year, new(191)},
		{"an unknown maximum", store.HeartRate{}, "", year, new(191)},
		{"an unknown maximum without heart rate", store.HeartRate{}, "", nil, nil},
		{"rounded to the nearest bpm", store.HeartRate{MaxHeartRate: new(185)}, "",
			[]dayRow{day("2026-06-01", 190.5)}, new(191)},
		{"rounded to the maximum", store.HeartRate{MaxHeartRate: new(185)}, "",
			[]dayRow{day("2026-06-01", 185.4)}, nil},
		{"the first day of the 12 months counts, the day before does not", store.HeartRate{MaxHeartRate: new(185)}, "",
			[]dayRow{day("2025-12-13", 210), day("2025-12-14", 200), day("2026-12-13", 190)}, new(200)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			e := newHeartRateEnv(t)
			e.mustSetHeartRate(t, e.user, "UTC", tc.settings, tc.dateOfBirth)
			e.mustWriteDays(t, e.user, "heart_rate", time.UTC, tc.days...)

			got, err := EffectiveHeartRate(t.Context(), e.store, clock.NewFake(heartRateNow), e.user.ID)
			require.NoError(t, err)
			require.Equal(t, tc.want, got.SuggestedMaxHeartRate)
		})
	}
}

// Given a user in America/Los_Angeles, where 10:00 UTC on 2026-12-13 is still 2026-12-12 until 08:00
// UTC, then the age, the 30 days and the 12 months end on their today, 2026-12-12 (criteria 1, 2
// and 5).
func TestEffectiveHeartRate_TodayIsTheDateInTheTimezoneOfTheUser(t *testing.T) {
	t.Parallel()

	la := mustLoad(t, "America/Los_Angeles")

	e := newHeartRateEnv(t)
	e.mustSetHeartRate(t, e.user, "America/Los_Angeles", store.HeartRate{}, "1990-12-13")
	e.mustWriteDays(t, e.user, "resting_heart_rate", la, day("2026-11-13", 60), day("2026-12-12", 50))
	e.mustWriteDays(t, e.user, "heart_rate", la, day("2025-12-13", 195), day("2026-12-12", 170))

	got, err := EffectiveHeartRate(t.Context(), e.store, clock.NewFake(time.Date(2026, 12, 13, 5, 0, 0, 0, time.UTC)),
		e.user.ID)
	require.NoError(t, err)
	require.Equal(t, HeartRate{
		MaxHeartRate:          estimated(184),
		RestingHeartRate:      median(55),
		ZoneMethod:            ZoneMethodPercentMax,
		Zones:                 []int{92, 110, 129, 147, 166},
		SuggestedMaxHeartRate: new(195),
	}, got)
}

// Given the data of another user only, then the user has no resting heart rate and no suggestion.
func TestEffectiveHeartRate_ReadsTheDataOfTheUserOnly(t *testing.T) {
	t.Parallel()

	e := newHeartRateEnv(t)
	e.mustWriteDays(t, e.other, "resting_heart_rate", time.UTC, day("2026-12-13", 50))
	e.mustWriteDays(t, e.other, "heart_rate", time.UTC, day("2026-12-13", 190))

	got, err := EffectiveHeartRate(t.Context(), e.store, clock.NewFake(heartRateNow), e.user.ID)
	require.NoError(t, err)
	require.Equal(t, HeartRate{ZoneMethod: ZoneMethodPercentMax}, got)
}

// Given no user of the id, then EffectiveHeartRate returns store.ErrNotFound.
func TestEffectiveHeartRate_UnknownUserIsNotFound(t *testing.T) {
	t.Parallel()

	e := newHeartRateEnv(t)

	_, err := EffectiveHeartRate(t.Context(), e.store, clock.NewFake(heartRateNow), e.other.ID+1)
	require.ErrorIs(t, err, store.ErrNotFound)
}
