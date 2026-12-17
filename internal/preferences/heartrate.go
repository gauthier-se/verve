package preferences

import (
	"math"
	"time"

	"github.com/gauthier-se/verve/internal/store"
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
}

// computeHeartRate returns the effective heart rate values of in (FR-8).
func computeHeartRate(in heartRateInputs) HeartRate {
	hr := HeartRate{
		MaxHeartRate:     maxHeartRate(in),
		RestingHeartRate: manualValue(in.settings.RestingHeartRate),
		ZoneMethod:       ZoneMethodPercentMax,
	}

	if in.settings.ZoneMethod != nil {
		hr.ZoneMethod = *in.settings.ZoneMethod
	}

	hr.Zones = zones(hr, in.settings.ZoneBounds)

	return hr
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
		return bounds
	}

	if bounds == nil {
		bounds = defaultZoneBounds
	}

	if hr.MaxHeartRate == nil {
		return nil
	}

	floor, reserve := 0, hr.MaxHeartRate.Value

	if hr.ZoneMethod == ZoneMethodKarvonen {
		if hr.RestingHeartRate == nil {
			return nil
		}

		floor, reserve = hr.RestingHeartRate.Value, hr.MaxHeartRate.Value-hr.RestingHeartRate.Value
	}

	lowers := make([]int, len(bounds))
	for i, bound := range bounds {
		// bound x reserve / 100 is exact in floating point at its halves, which round up.
		lowers[i] = floor + int(math.Round(float64(bound*reserve)/100))
	}

	return lowers
}
