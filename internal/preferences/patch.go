package preferences

import (
	"errors"
	"slices"

	"github.com/gauthier-se/verve/internal/store"
)

// The errors of a preference out of its list or range, whose messages are the stable codes that the
// API answers with (Data and API notes of User preferences and profile).
var (
	ErrLanguageUnsupported        = errors.New("language_unsupported")
	ErrUnitSystemInvalid          = errors.New("unit_system_invalid")
	ErrUnitsInvalid               = errors.New("units_invalid")
	ErrThemeInvalid               = errors.New("theme_invalid")
	ErrWeekStartInvalid           = errors.New("week_start_invalid")
	ErrSleepWindowStartInvalid    = errors.New("sleep_window_start_invalid")
	ErrStaleThresholdHoursInvalid = errors.New("stale_threshold_hours_invalid")
	ErrGoalsInvalid               = errors.New("goals_invalid")
	ErrHeartRateInvalid           = errors.New("heart_rate_invalid")
	ErrTodayLayoutInvalid         = errors.New("today_layout_invalid")
)

// The values of the preferences with a closed list.
var (
	languages   = []string{"en", "fr"}
	unitSystems = []string{"metric", "imperial"}
	themes      = []string{"light", "dark", "system"}
	weekStarts  = []string{WeekStartMonday, WeekStartSunday}
	zoneMethods = []string{ZoneMethodPercentMax, ZoneMethodKarvonen, ZoneMethodCustom}
	// cards are the ids of the cards of the Today page (FR-1 there), which never change, so that a
	// stored layout stays valid: plan, which comes in M3, included.
	cards = []string{
		"steps", "active_energy", "exercise_minutes", "resting_heart_rate", "heart_rate_variability",
		"sleep", "weight", "nutrition", "last_workout", "plan",
	}
)

// The week starts.
const (
	WeekStartMonday = "monday"
	WeekStartSunday = "sunday"
)

// The zone methods of the heart rate settings.
const (
	ZoneMethodPercentMax = "percent_max"
	ZoneMethodKarvonen   = "karvonen"
	ZoneMethodCustom     = "custom"
)

// SupportsLanguage reports whether Verve is translated into language, a code such as fr.
func SupportsLanguage(language string) bool {
	return slices.Contains(languages, language)
}

// Field is a preference of a Patch. Its zero value keeps the stored preference, and Set changes it.
type Field[T any] struct {
	// Set tells that the patch changes the preference to Value.
	Set bool
	// Value is the new preference: nil, or an object without values, unsets it.
	Value T
}

// Set returns the Field that changes a preference to value.
func Set[T any](value T) Field[T] {
	return Field[T]{Set: true, Value: value}
}

// Patch is a change of the preferences of a user: each Field set replaces its preference, and the
// objects Units, Goals and HeartRate are replaced as a whole.
type Patch struct {
	Timezone            Field[*string]
	Language            Field[*string]
	UnitSystem          Field[*string]
	Units               Field[store.Units]
	Theme               Field[*string]
	WeekStart           Field[*string]
	SleepWindowStart    Field[*int]
	StaleThresholdHours Field[*int]
	Goals               Field[store.Goals]
	HeartRate           Field[store.HeartRate]
	TodayLayout         Field[[]store.TodayCard]
}

// Validate returns the error of the first preference of p out of its list or range, in the order of
// the table of the Data and API notes, or nil when they all are in theirs.
func (p Patch) Validate() error {
	checks := []struct {
		valid bool
		err   error
	}{
		{p.Timezone.Value == nil || validTimezone(*p.Timezone.Value), ErrTimezoneInvalid},
		{oneOf(p.Language.Value, languages), ErrLanguageUnsupported},
		{oneOf(p.UnitSystem.Value, unitSystems), ErrUnitSystemInvalid},
		{validUnits(p.Units.Value), ErrUnitsInvalid},
		{oneOf(p.Theme.Value, themes), ErrThemeInvalid},
		{oneOf(p.WeekStart.Value, weekStarts), ErrWeekStartInvalid},
		{within(p.SleepWindowStart.Value, 0, 23), ErrSleepWindowStartInvalid},
		{within(p.StaleThresholdHours.Value, 1, 168), ErrStaleThresholdHoursInvalid},
		{validGoals(p.Goals.Value), ErrGoalsInvalid},
		{validHeartRate(p.HeartRate.Value), ErrHeartRateInvalid},
		{validTodayLayout(p.TodayLayout.Value), ErrTodayLayoutInvalid},
	}

	for _, check := range checks {
		if !check.valid {
			return check.err
		}
	}

	return nil
}

// changes reports whether p sets a preference.
func (p Patch) changes() bool {
	return p.Timezone.Set || p.Language.Set || p.UnitSystem.Set || p.Units.Set || p.Theme.Set ||
		p.WeekStart.Set || p.SleepWindowStart.Set || p.StaleThresholdHours.Set || p.Goals.Set ||
		p.HeartRate.Set || p.TodayLayout.Set
}

// apply returns prefs with the preferences that p sets replaced.
func (p Patch) apply(prefs store.Preferences) store.Preferences {
	if p.Timezone.Set {
		prefs.Timezone = ""
		if p.Timezone.Value != nil {
			prefs.Timezone = *p.Timezone.Value
		}
	}

	apply(&prefs.Language, p.Language)
	apply(&prefs.UnitSystem, p.UnitSystem)
	apply(&prefs.Units, p.Units)
	apply(&prefs.Theme, p.Theme)
	apply(&prefs.WeekStart, p.WeekStart)
	apply(&prefs.SleepWindowStart, p.SleepWindowStart)
	apply(&prefs.StaleThresholdHours, p.StaleThresholdHours)
	apply(&prefs.Goals, p.Goals)
	apply(&prefs.HeartRate, p.HeartRate)
	apply(&prefs.TodayLayout, p.TodayLayout)

	return prefs
}

// apply replaces *preference with the value of field when field is set.
func apply[T any](preference *T, field Field[T]) {
	if field.Set {
		*preference = field.Value
	}
}

// validTimezone reports whether name is an IANA timezone name.
func validTimezone(name string) bool {
	_, err := loadTimezone(name)

	return err == nil
}

// oneOf reports whether value is nil or one of values.
func oneOf(value *string, values []string) bool {
	return value == nil || slices.Contains(values, *value)
}

// within reports whether value is nil or from low to high, both included.
func within(value *int, low, high int) bool {
	return value == nil || (low <= *value && *value <= high)
}

// validUnits reports whether each unit of units is one of its dimension.
func validUnits(units store.Units) bool {
	return oneOf(units.Weight, []string{"kg", "lb", "st"}) &&
		oneOf(units.Distance, []string{"km", "mi"}) &&
		oneOf(units.Height, []string{"cm", "ftin"}) &&
		oneOf(units.Energy, []string{"kcal", "kJ"}) &&
		oneOf(units.Temperature, []string{"degC", "degF"}) &&
		oneOf(units.Elevation, []string{"m", "ft"})
}

// validGoals reports whether each goal of goals is in its range (FR-10).
func validGoals(goals store.Goals) bool {
	return within(goals.Steps, 1, 100_000) &&
		within(goals.SleepMinutes, 60, 960) &&
		within(goals.ExerciseMinutesPerWeek, 1, 3_000)
}

// validHeartRate reports whether the heart rate settings hr are in their lists and ranges (FR-8): 5
// strictly increasing zone bounds, from 1 to 100 percent, or from 30 to 240 bpm for custom, which
// needs them.
func validHeartRate(hr store.HeartRate) bool {
	if !within(hr.MaxHeartRate, 100, 240) || !within(hr.RestingHeartRate, 30, 120) ||
		!oneOf(hr.ZoneMethod, zoneMethods) {
		return false
	}

	custom := hr.ZoneMethod != nil && *hr.ZoneMethod == ZoneMethodCustom
	if hr.ZoneBounds == nil {
		return !custom
	}

	low, high := 1, 100
	if custom {
		low, high = 30, 240
	}

	if len(hr.ZoneBounds) != 5 {
		return false
	}

	for i, bound := range hr.ZoneBounds {
		if bound < low || bound > high || (i > 0 && bound <= hr.ZoneBounds[i-1]) {
			return false
		}
	}

	return true
}

// validTodayLayout reports whether each card of layout is a card of the Today page, named once.
func validTodayLayout(layout []store.TodayCard) bool {
	seen := make(map[string]bool, len(layout))

	for _, card := range layout {
		if !slices.Contains(cards, card.Card) || seen[card.Card] {
			return false
		}

		seen[card.Card] = true
	}

	return true
}
