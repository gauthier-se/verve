package preferences

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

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
