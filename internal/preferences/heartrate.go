package preferences

import (
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"time"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
)

// The keys of the metric types that the effective heart rate values read.
const (
	heartRateKey        = "heart_rate"
	restingHeartRateKey = "resting_heart_rate"
)

// HeartRateOrigin is where an effective heart rate comes from (FR-8).
type HeartRateOrigin string

// The origins of an effective heart rate.
const (
	// HeartRateManual is a heart rate that the user set.
	HeartRateManual HeartRateOrigin = "manual"
	// HeartRateEstimated is a maximum of the Tanaka estimate, from the age of the user.
	HeartRateEstimated HeartRateOrigin = "estimated"
	// HeartRateMedian is a resting heart rate of the median of the daily means of the last 30 days.
	HeartRateMedian HeartRateOrigin = "median"
)

// HeartRateValue is an effective heart rate, in bpm, with its origin.
type HeartRateValue struct {
	Value  int
	Origin HeartRateOrigin
}

// HeartRate are the effective heart rate values of a user (FR-8), the ones that the workouts use.
type HeartRate struct {
	// MaxHeartRate is nil without a manual value or a date of birth.
	MaxHeartRate *HeartRateValue
	// RestingHeartRate is nil without a manual value or a sample in the last 30 days.
	RestingHeartRate *HeartRateValue
	// ZoneMethod is percent_max, karvonen or custom: percent_max when the user chose none.
	ZoneMethod string
	// Zones are the lower bounds of the 5 zones in bpm, nil when the method needs an unknown value.
	Zones []int
	// SuggestedMaxHeartRate is the highest daily maximum of heart_rate of the last 12 months, in
	// bpm, when it exceeds the maximum or the maximum is unknown, and nil otherwise.
	SuggestedMaxHeartRate *int
}

// defaultZoneBounds are the lower bounds of the zones in percent when the user set none (FR-8).
var defaultZoneBounds = []int{50, 60, 70, 80, 90}

// heartRateInputs are what the effective heart rate values of a user are computed from.
type heartRateInputs struct {
	settings store.HeartRate
	// dateOfBirth is the date of birth of the profile, at midnight UTC, nil while unknown.
	dateOfBirth *time.Time
	// today is the date of the user, in their timezone: only its year, month and day count.
	today time.Time
	// restingMeans are the daily means of resting_heart_rate of the last 30 days.
	restingMeans []float64
	// highestMax is the highest daily maximum of heart_rate of the last 12 months, nil without one.
	highestMax *float64
}

// EffectiveHeartRate returns the effective heart rate values of the user of userID (FR-8), read
// through repos, today being the date of the time of clk in their timezone: from their heart rate
// settings, their date of birth, the daily aggregates of resting_heart_rate of the 30 days that end
// today, and those of heart_rate of the 12 months that end today, from the day after the same date
// a year before. It returns store.ErrNotFound when no user has userID.
func EffectiveHeartRate(ctx context.Context, repos store.Repositories, clk clock.Clock, userID int64) (HeartRate, error) {
	prefs, err := repos.Preferences().Get(ctx, userID)
	if err != nil {
		return HeartRate{}, err
	}

	loc, err := LocationOf(prefs)
	if err != nil {
		return HeartRate{}, fmt.Errorf("load timezone of user %d: %w", userID, err)
	}

	profile, err := repos.Profiles().Get(ctx, userID)
	if err != nil {
		return HeartRate{}, err
	}

	today := clk.Now().In(loc)
	year, month, date := today.Date()
	// midnight returns the local midnight that starts the day years and days after today.
	midnight := func(years, days int) time.Time {
		return time.Date(year+years, month, date+days, 0, 0, 0, 0, loc).UTC()
	}

	in := heartRateInputs{settings: prefs.HeartRate, today: today}
	if profile.DateOfBirth != nil {
		in.dateOfBirth = &profile.DateOfBirth.Value
	}

	if prefs.HeartRate.RestingHeartRate == nil {
		rows, err := listDaily(ctx, repos, userID, restingHeartRateKey,
			midnight(0, -29), midnight(0, 1))
		if err != nil {
			return HeartRate{}, err
		}

		for _, row := range rows {
			in.restingMeans = append(in.restingMeans, row.Sum/float64(row.Count))
		}
	}

	rows, err := listDaily(ctx, repos, userID, heartRateKey,
		midnight(-1, 1), midnight(0, 1))
	if err != nil {
		return HeartRate{}, err
	}

	for _, row := range rows {
		if row.Max != nil && (in.highestMax == nil || *row.Max > *in.highestMax) {
			in.highestMax = row.Max
		}
	}

	return computeHeartRate(in), nil
}

// listDaily returns the daily rows of the user of userID and of the type of key that start in
// [from, to), read through repos, or none without the type in the catalog.
func listDaily(ctx context.Context, repos store.Repositories, userID int64, key string, from, to time.Time) ([]store.AggregateRow, error) {
	metricType, err := repos.MetricTypes().GetByKey(ctx, key)
	if errors.Is(err, store.ErrNotFound) {
		return nil, nil
	}

	if err != nil {
		return nil, fmt.Errorf("read daily %s: %w", key, err)
	}

	rows, err := repos.Aggregates().ListDaily(ctx, userID, metricType.ID, from, to)
	if err != nil {
		return nil, fmt.Errorf("read daily %s: %w", key, err)
	}

	return rows, nil
}

// computeHeartRate returns the effective heart rate values of in (FR-8).
func computeHeartRate(in heartRateInputs) HeartRate {
	hr := HeartRate{
		MaxHeartRate:     maxHeartRate(in),
		RestingHeartRate: restingHeartRate(in),
		ZoneMethod:       ZoneMethodPercentMax,
	}

	if in.settings.ZoneMethod != nil {
		hr.ZoneMethod = *in.settings.ZoneMethod
	}

	hr.Zones = zones(hr, in.settings.ZoneBounds)

	if in.highestMax != nil {
		highest := int(math.Round(*in.highestMax))
		if hr.MaxHeartRate == nil || highest > hr.MaxHeartRate.Value {
			hr.SuggestedMaxHeartRate = &highest
		}
	}

	return hr
}

// restingHeartRate returns the manual resting heart rate of in, or without one the median of its
// daily means rounded to the nearest bpm, the mean of the two middle ones for an even count, or nil
// without a daily mean.
func restingHeartRate(in heartRateInputs) *HeartRateValue {
	if in.settings.RestingHeartRate != nil || len(in.restingMeans) == 0 {
		return manualValue(in.settings.RestingHeartRate)
	}

	means := slices.Sorted(slices.Values(in.restingMeans))
	middle := len(means) / 2

	value := means[middle]
	if len(means)%2 == 0 {
		value = (means[middle-1] + means[middle]) / 2
	}

	return &HeartRateValue{Value: int(math.Round(value)), Origin: HeartRateMedian}
}

// maxHeartRate returns the manual maximum of in, or without one the Tanaka estimate of the age of
// the user on today, 208 - 0.7 x age rounded to the nearest bpm, or nil without a date of birth.
func maxHeartRate(in heartRateInputs) *HeartRateValue {
	if in.settings.MaxHeartRate != nil {
		return manualValue(in.settings.MaxHeartRate)
	}

	if in.dateOfBirth == nil {
		return nil
	}

	age := ageOn(*in.dateOfBirth, in.today)

	// 208 - 0.7 x age is (2080 - 7 x age) / 10, whose halves are exact in floating point.
	return &HeartRateValue{Value: int(math.Round(float64(2080-7*age) / 10)), Origin: HeartRateEstimated}
}

// ageOn returns the age in whole years on the date of today of a user born on dateOfBirth: a user
// born on 29 February has their birthday on 1 March of a year without one, as parseDateOfBirth says.
func ageOn(dateOfBirth, today time.Time) int {
	year, month, day := today.Date()
	date := time.Date(year, month, day, 0, 0, 0, 0, time.UTC)

	age := year - dateOfBirth.Year()
	if dateOfBirth.AddDate(age, 0, 0).After(date) {
		age--
	}

	return age
}

// manualValue returns bpm with the origin manual, or nil for nil.
func manualValue(bpm *int) *HeartRateValue {
	if bpm == nil {
		return nil
	}

	return &HeartRateValue{Value: *bpm, Origin: HeartRateManual}
}

// zones returns the lower bounds of the zones of the method of hr in bpm, rounded to the nearest
// bpm, bounds being the bounds that the user set: in percent of the maximum for percent_max, in
// percent of the heart rate reserve added to the resting heart rate for karvonen, and in bpm for
// custom. It returns nil when the method needs a value that hr lacks.
func zones(hr HeartRate, bounds []int) []int {
	if hr.ZoneMethod == ZoneMethodCustom {
		return slices.Clone(bounds)
	}

	if bounds == nil {
		bounds = defaultZoneBounds
	}

	if hr.MaxHeartRate == nil {
		return nil
	}

	// Each zone starts at base plus its bound in percent of span: the maximum for percent_max.
	base, span := 0, hr.MaxHeartRate.Value

	if hr.ZoneMethod == ZoneMethodKarvonen {
		if hr.RestingHeartRate == nil {
			return nil
		}

		base, span = hr.RestingHeartRate.Value, hr.MaxHeartRate.Value-hr.RestingHeartRate.Value
	}

	lowers := make([]int, len(bounds))
	for i, bound := range bounds {
		// bound x span / 100 is exact in floating point at its halves, which round up.
		lowers[i] = base + int(math.Round(float64(bound*span)/100))
	}

	return lowers
}
