package preferences

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
	"github.com/gauthier-se/verve/internal/store/sqlite"
	"github.com/gauthier-se/verve/internal/store/sqlite/sqlitetest"
)

// newTestUser returns a store on a migrated database in a fresh temporary directory, and a user of
// it without preferences. The store is closed at the end of the test.
func newTestUser(t *testing.T) (store.Store, store.User) {
	t.Helper()

	db := sqlitetest.Open(t, filepath.Join(t.TempDir(), "verve.db"))

	s := sqlite.New(db, clock.NewFake(time.Date(2026, 11, 6, 9, 0, 0, 0, time.UTC)))
	t.Cleanup(func() { require.NoError(t, s.Close(context.Background())) })

	user, err := s.Users().Create(t.Context(), store.NewUser{Username: "alice", Role: store.RoleMember})
	require.NoError(t, err)

	return s, user
}

// Given a user without a timezone, then Location reports UTC as their effective zone.
func TestLocation_UserWithoutTimezoneIsInUTC(t *testing.T) {
	t.Parallel()

	s, user := newTestUser(t)

	loc, err := Location(t.Context(), s.Preferences(), user.ID)
	require.NoError(t, err)
	require.Equal(t, time.UTC, loc)
}

// Given a user who confirmed a timezone, then Location returns it: a time of the user falls on the
// local day and hour of that zone.
func TestLocation_ReturnsTheConfirmedTimezone(t *testing.T) {
	t.Parallel()

	s, user := newTestUser(t)

	_, err := Update(t.Context(), s, &fakeRecomputer{}, user.ID, timezone("America/New_York"))
	require.NoError(t, err)

	loc, err := Location(t.Context(), s.Preferences(), user.ID)
	require.NoError(t, err)
	require.Equal(t, "America/New_York", loc.String())

	local := time.Date(2026, 11, 6, 2, 30, 0, 0, time.UTC).In(loc)
	require.Equal(t, "2026-11-05 21:30 EST", local.Format("2006-01-02 15:04 MST"))
}

// timezone returns the patch that changes the timezone to name.
func timezone(name string) Patch {
	return Patch{Timezone: Set(&name)}
}

// Given a valid IANA name, then Update stores it and returns the preferences. Given a name that is
// not one, then ErrTimezoneInvalid, and the user keeps the timezone they had. The posix/ and right/
// trees that many systems install beside the IANA names load from their database, but not from the
// embedded one, and right/ counts leap seconds.
func TestUpdate_StoresOnlyValidTimezoneNames(t *testing.T) {
	t.Parallel()

	s, user := newTestUser(t)
	ctx := t.Context()

	for _, name := range []string{"Europe/Paris", "UTC", "Etc/GMT+5", "Asia/Kathmandu"} {
		got, err := Update(ctx, s, &fakeRecomputer{}, user.ID, timezone(name))
		require.NoError(t, err, name)
		require.Equal(t, store.Preferences{Timezone: name}, got)
	}

	for _, name := range []string{
		"", "Local", "Mars/Olympus_Mons", "Europe/../Europe/Paris", "/etc/localtime",
		"posix/Europe/Paris", "right/Europe/Paris",
	} {
		_, err := Update(ctx, s, &fakeRecomputer{}, user.ID, timezone(name))
		require.ErrorIs(t, err, ErrTimezoneInvalid, name)
	}

	got, err := s.Preferences().Get(ctx, user.ID)
	require.NoError(t, err)
	require.Equal(t, store.Preferences{Timezone: "Asia/Kathmandu"}, got)
}

// fakeRecomputer records the users whose aggregates it recomputes, and returns err.
type fakeRecomputer struct {
	users []int64
	err   error
}

func (f *fakeRecomputer) RecomputeAll(_ context.Context, _ store.Repositories, userID int64) error {
	f.users = append(f.users, userID)

	return f.err
}

// Given a change of timezone, then Update recomputes the aggregates of the user. Given the timezone
// the user has, then it recomputes nothing. Given a recomputation that fails, then neither the
// timezone nor the other preferences of the patch are stored, since they share a transaction.
func TestUpdate_RecomputesTheAggregatesOnAChangeOfTimezone(t *testing.T) {
	t.Parallel()

	s, user := newTestUser(t)
	ctx := t.Context()
	recomputer := &fakeRecomputer{}

	_, err := Update(ctx, s, recomputer, user.ID, timezone("Europe/Paris"))
	require.NoError(t, err)
	require.Equal(t, []int64{user.ID}, recomputer.users)

	_, err = Update(ctx, s, recomputer, user.ID, timezone("Europe/Paris"))
	require.NoError(t, err)
	require.Equal(t, []int64{user.ID}, recomputer.users)

	failing := &fakeRecomputer{err: errors.New("disk on fire")}

	patch := timezone("Asia/Kolkata")
	patch.Theme = Set(new("dark"))

	_, err = Update(ctx, s, failing, user.ID, patch)
	require.ErrorIs(t, err, failing.err)

	got, err := s.Preferences().Get(ctx, user.ID)
	require.NoError(t, err)
	require.Equal(t, store.Preferences{Timezone: "Europe/Paris"}, got)
}

// Given a user without a timezone, whose aggregates follow UTC, when they confirm UTC, then nothing
// is recomputed, since their effective timezone does not change. Given null, then the timezone is
// unset, and nothing is recomputed from UTC either.
func TestUpdate_ConfirmingUTCWithoutATimezoneRecomputesNothing(t *testing.T) {
	t.Parallel()

	s, user := newTestUser(t)
	recomputer := &fakeRecomputer{}

	got, err := Update(t.Context(), s, recomputer, user.ID, timezone("UTC"))
	require.NoError(t, err)
	require.Equal(t, store.Preferences{Timezone: "UTC"}, got)

	got, err = Update(t.Context(), s, recomputer, user.ID, Patch{Timezone: Set[*string](nil)})
	require.NoError(t, err)
	require.Equal(t, store.Preferences{}, got)
	require.Empty(t, recomputer.users)
}

// Given a patch, then Update stores the preferences it sets, keeps the ones it leaves out, and
// unsets the ones it sets to nil. Given an invalid patch, then it returns the error of its first
// invalid preference and changes nothing.
func TestUpdate_MergesThePatchIntoTheStoredPreferences(t *testing.T) {
	t.Parallel()

	s, user := newTestUser(t)
	ctx := t.Context()

	_, err := Update(ctx, s, &fakeRecomputer{}, user.ID, Patch{
		Language: Set(new("fr")), Theme: Set(new("dark")), Goals: Set(store.Goals{Steps: new(8_000)}),
	})
	require.NoError(t, err)

	want := store.Preferences{Language: new("fr"), Goals: store.Goals{SleepMinutes: new(420)}}

	got, err := Update(ctx, s, &fakeRecomputer{}, user.ID, Patch{
		Theme: Set[*string](nil), Goals: Set(store.Goals{SleepMinutes: new(420)}),
	})
	require.NoError(t, err)
	require.Equal(t, want, got)

	_, err = Update(ctx, s, &fakeRecomputer{}, user.ID, Patch{Language: Set(new("en")), Theme: Set(new("auto"))})
	require.ErrorIs(t, err, ErrThemeInvalid)

	got, err = s.Preferences().Get(ctx, user.ID)
	require.NoError(t, err)
	require.Equal(t, want, got)
}

// allCards are the ids of the cards of the Today page (Today FR-1), in their default order.
var allCards = []string{
	"steps", "active_energy", "exercise_minutes", "resting_heart_rate", "heart_rate_variability",
	"sleep", "weight", "nutrition", "last_workout", "plan",
}

// layout returns a Today layout of cards, none hidden.
func layout(cards ...string) []store.TodayCard {
	list := make([]store.TodayCard, 0, len(cards))
	for _, card := range cards {
		list = append(list, store.TodayCard{Card: card})
	}

	return list
}

// zoneBounds returns the zone bounds of a heart rate patch.
func zoneBounds(method *string, bounds ...int) Patch {
	return Patch{HeartRate: Set(store.HeartRate{ZoneMethod: method, ZoneBounds: bounds})}
}

// Given a patch whose values are in their list or range, the bounds of each range included, or
// null, then Validate accepts it (criteria 4 to 6).
func TestValidate_AcceptsTheValuesOfEachListAndRange(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		patch Patch
	}{
		{"nothing", Patch{}},
		{"timezone", Patch{Timezone: Set(new("Europe/Paris"))}},
		{"language en", Patch{Language: Set(new("en"))}},
		{"language fr", Patch{Language: Set(new("fr"))}},
		{"unit system metric", Patch{UnitSystem: Set(new("metric"))}},
		{"unit system imperial", Patch{UnitSystem: Set(new("imperial"))}},
		{"metric units", Patch{Units: Set(store.Units{
			Weight: new("kg"), Distance: new("km"), Height: new("cm"), Energy: new("kcal"),
			Temperature: new("degC"), Elevation: new("m"),
		})}},
		{"imperial units", Patch{Units: Set(store.Units{
			Weight: new("lb"), Distance: new("mi"), Height: new("ftin"), Energy: new("kJ"),
			Temperature: new("degF"), Elevation: new("ft"),
		})}},
		{"weight in stones", Patch{Units: Set(store.Units{Weight: new("st")})}},
		{"no units", Patch{Units: Set(store.Units{})}},
		{"theme light", Patch{Theme: Set(new("light"))}},
		{"theme dark", Patch{Theme: Set(new("dark"))}},
		{"theme system", Patch{Theme: Set(new("system"))}},
		{"week start monday", Patch{WeekStart: Set(new("monday"))}},
		{"week start sunday", Patch{WeekStart: Set(new("sunday"))}},
		{"sleep window 0", Patch{SleepWindowStart: Set(new(0))}},
		{"sleep window 23", Patch{SleepWindowStart: Set(new(23))}},
		{"stale threshold 1", Patch{StaleThresholdHours: Set(new(1))}},
		{"stale threshold 168", Patch{StaleThresholdHours: Set(new(168))}},
		{"lowest goals", Patch{Goals: Set(store.Goals{
			Steps: new(1), SleepMinutes: new(60), ExerciseMinutesPerWeek: new(1),
		})}},
		{"highest goals", Patch{Goals: Set(store.Goals{
			Steps: new(100_000), SleepMinutes: new(960), ExerciseMinutesPerWeek: new(3_000),
		})}},
		{"lowest heart rates", Patch{HeartRate: Set(store.HeartRate{MaxHeartRate: new(100), RestingHeartRate: new(30)})}},
		{"highest heart rates", Patch{HeartRate: Set(store.HeartRate{MaxHeartRate: new(240), RestingHeartRate: new(120)})}},
		{"percent of the maximum", Patch{HeartRate: Set(store.HeartRate{ZoneMethod: new("percent_max")})}},
		{"karvonen", Patch{HeartRate: Set(store.HeartRate{ZoneMethod: new("karvonen")})}},
		{"percent bounds without a method", zoneBounds(nil, 1, 2, 3, 4, 100)},
		{"percent bounds of percent_max", zoneBounds(new("percent_max"), 50, 60, 70, 80, 90)},
		{"percent bounds of karvonen", zoneBounds(new("karvonen"), 1, 25, 50, 75, 100)},
		{"bpm bounds of custom", zoneBounds(new("custom"), 30, 100, 150, 200, 240)},
		{"no heart rate settings", Patch{HeartRate: Set(store.HeartRate{})}},
		{"every card", Patch{TodayLayout: Set(layout(allCards...))}},
		{"some cards, some hidden", Patch{TodayLayout: Set([]store.TodayCard{
			{Card: "sleep"}, {Card: "steps", Hidden: true}, {Card: "plan", Hidden: true},
		})}},
		{"no card", Patch{TodayLayout: Set([]store.TodayCard{})}},
		{"every preference unset", Patch{
			Timezone: Set[*string](nil), Language: Set[*string](nil), UnitSystem: Set[*string](nil),
			Units: Set(store.Units{}), Theme: Set[*string](nil), WeekStart: Set[*string](nil),
			SleepWindowStart: Set[*int](nil), StaleThresholdHours: Set[*int](nil), Goals: Set(store.Goals{}),
			HeartRate: Set(store.HeartRate{}), TodayLayout: Set[[]store.TodayCard](nil),
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			require.NoError(t, tc.patch.Validate())
		})
	}
}

// Given a value out of its list or range, the values just outside each range included, then
// Validate returns the error of its field, whose message is the code that the API answers with
// (criteria 4 to 6).
func TestValidate_RefusesAValueOutOfItsListOrRangeWithTheCodeOfItsField(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		patch Patch
		want  error
		code  string
	}{
		{"timezone", Patch{Timezone: Set(new("Mars/Olympus_Mons"))}, ErrTimezoneInvalid, "timezone_invalid"},
		{"empty timezone", Patch{Timezone: Set(new(""))}, ErrTimezoneInvalid, "timezone_invalid"},
		{"language", Patch{Language: Set(new("de"))}, ErrLanguageUnsupported, "language_unsupported"},
		{"language in capitals", Patch{Language: Set(new("EN"))}, ErrLanguageUnsupported, "language_unsupported"},
		{"empty language", Patch{Language: Set(new(""))}, ErrLanguageUnsupported, "language_unsupported"},
		{"unit system", Patch{UnitSystem: Set(new("si"))}, ErrUnitSystemInvalid, "unit_system_invalid"},
		{"weight", Patch{Units: Set(store.Units{Weight: new("g")})}, ErrUnitsInvalid, "units_invalid"},
		{"distance", Patch{Units: Set(store.Units{Distance: new("m")})}, ErrUnitsInvalid, "units_invalid"},
		{"height", Patch{Units: Set(store.Units{Height: new("ft")})}, ErrUnitsInvalid, "units_invalid"},
		{"energy", Patch{Units: Set(store.Units{Energy: new("kj")})}, ErrUnitsInvalid, "units_invalid"},
		{"temperature", Patch{Units: Set(store.Units{Temperature: new("K")})}, ErrUnitsInvalid, "units_invalid"},
		{"elevation", Patch{Units: Set(store.Units{Elevation: new("km")})}, ErrUnitsInvalid, "units_invalid"},
		{"theme", Patch{Theme: Set(new("auto"))}, ErrThemeInvalid, "theme_invalid"},
		{"week start", Patch{WeekStart: Set(new("saturday"))}, ErrWeekStartInvalid, "week_start_invalid"},
		{"sleep window -1", Patch{SleepWindowStart: Set(new(-1))}, ErrSleepWindowStartInvalid, "sleep_window_start_invalid"},
		{"sleep window 24", Patch{SleepWindowStart: Set(new(24))}, ErrSleepWindowStartInvalid, "sleep_window_start_invalid"},
		{"stale threshold 0", Patch{StaleThresholdHours: Set(new(0))}, ErrStaleThresholdHoursInvalid, "stale_threshold_hours_invalid"},
		{"stale threshold 169", Patch{StaleThresholdHours: Set(new(169))}, ErrStaleThresholdHoursInvalid, "stale_threshold_hours_invalid"},
		{"steps 0", Patch{Goals: Set(store.Goals{Steps: new(0)})}, ErrGoalsInvalid, "goals_invalid"},
		{"steps 100,001", Patch{Goals: Set(store.Goals{Steps: new(100_001)})}, ErrGoalsInvalid, "goals_invalid"},
		{"sleep 59 minutes", Patch{Goals: Set(store.Goals{SleepMinutes: new(59)})}, ErrGoalsInvalid, "goals_invalid"},
		{"sleep 961 minutes", Patch{Goals: Set(store.Goals{SleepMinutes: new(961)})}, ErrGoalsInvalid, "goals_invalid"},
		{"exercise 0 minutes", Patch{Goals: Set(store.Goals{ExerciseMinutesPerWeek: new(0)})}, ErrGoalsInvalid, "goals_invalid"},
		{"exercise 3,001 minutes", Patch{Goals: Set(store.Goals{ExerciseMinutesPerWeek: new(3_001)})}, ErrGoalsInvalid, "goals_invalid"},
		{"maximum 99", Patch{HeartRate: Set(store.HeartRate{MaxHeartRate: new(99)})}, ErrHeartRateInvalid, "heart_rate_invalid"},
		{"maximum 241", Patch{HeartRate: Set(store.HeartRate{MaxHeartRate: new(241)})}, ErrHeartRateInvalid, "heart_rate_invalid"},
		{"resting 29", Patch{HeartRate: Set(store.HeartRate{RestingHeartRate: new(29)})}, ErrHeartRateInvalid, "heart_rate_invalid"},
		{"resting 121", Patch{HeartRate: Set(store.HeartRate{RestingHeartRate: new(121)})}, ErrHeartRateInvalid, "heart_rate_invalid"},
		{"zone method", Patch{HeartRate: Set(store.HeartRate{ZoneMethod: new("zones")})}, ErrHeartRateInvalid, "heart_rate_invalid"},
		{"percent bound 0", zoneBounds(nil, 0, 60, 70, 80, 90), ErrHeartRateInvalid, "heart_rate_invalid"},
		{"percent bound 101", zoneBounds(new("karvonen"), 50, 60, 70, 80, 101), ErrHeartRateInvalid, "heart_rate_invalid"},
		{"bpm bounds of percent_max", zoneBounds(new("percent_max"), 100, 120, 140, 160, 180), ErrHeartRateInvalid, "heart_rate_invalid"},
		{"bpm bound 29", zoneBounds(new("custom"), 29, 100, 150, 200, 240), ErrHeartRateInvalid, "heart_rate_invalid"},
		{"bpm bound 241", zoneBounds(new("custom"), 30, 100, 150, 200, 241), ErrHeartRateInvalid, "heart_rate_invalid"},
		{"custom without bounds", Patch{HeartRate: Set(store.HeartRate{ZoneMethod: new("custom")})}, ErrHeartRateInvalid, "heart_rate_invalid"},
		{"4 bounds", zoneBounds(nil, 50, 60, 70, 80), ErrHeartRateInvalid, "heart_rate_invalid"},
		{"6 bounds", zoneBounds(nil, 50, 60, 70, 80, 90, 95), ErrHeartRateInvalid, "heart_rate_invalid"},
		{"no bound", zoneBounds(nil, []int{}...), ErrHeartRateInvalid, "heart_rate_invalid"},
		{"equal bounds", zoneBounds(nil, 50, 60, 60, 80, 90), ErrHeartRateInvalid, "heart_rate_invalid"},
		{"decreasing bounds", zoneBounds(new("custom"), 100, 120, 110, 160, 180), ErrHeartRateInvalid, "heart_rate_invalid"},
		{"unknown card", Patch{TodayLayout: Set(layout("steps", "mood"))}, ErrTodayLayoutInvalid, "today_layout_invalid"},
		{"empty card", Patch{TodayLayout: Set(layout(""))}, ErrTodayLayoutInvalid, "today_layout_invalid"},
		{"repeated card", Patch{TodayLayout: Set([]store.TodayCard{
			{Card: "sleep"}, {Card: "steps"}, {Card: "sleep", Hidden: true},
		})}, ErrTodayLayoutInvalid, "today_layout_invalid"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			err := tc.patch.Validate()
			require.ErrorIs(t, err, tc.want)
			require.EqualError(t, err, tc.code)
		})
	}
}

// Given several invalid values, then Validate returns the error of the first in the order of the
// table of the Data and API notes: timezone, language, unitSystem, units, theme, weekStart,
// sleepWindowStart, staleThresholdHours, goals, heartRate and todayLayout (criterion 4).
func TestValidate_ReturnsTheFirstInvalidFieldInTheOrderOfTheTable(t *testing.T) {
	t.Parallel()

	invalid := Patch{
		Timezone:            Set(new("Mars/Olympus_Mons")),
		Language:            Set(new("de")),
		UnitSystem:          Set(new("si")),
		Units:               Set(store.Units{Weight: new("g")}),
		Theme:               Set(new("auto")),
		WeekStart:           Set(new("saturday")),
		SleepWindowStart:    Set(new(24)),
		StaleThresholdHours: Set(new(0)),
		Goals:               Set(store.Goals{Steps: new(0)}),
		HeartRate:           Set(store.HeartRate{MaxHeartRate: new(99)}),
		TodayLayout:         Set(layout("mood")),
	}

	// Each step makes the field of its error valid, so that the next one is the first invalid.
	for _, step := range []struct {
		want error
		fix  func(p *Patch)
	}{
		{ErrTimezoneInvalid, func(p *Patch) { p.Timezone = Set(new("Europe/Paris")) }},
		{ErrLanguageUnsupported, func(p *Patch) { p.Language = Set(new("fr")) }},
		{ErrUnitSystemInvalid, func(p *Patch) { p.UnitSystem = Set(new("metric")) }},
		{ErrUnitsInvalid, func(p *Patch) { p.Units = Set(store.Units{Weight: new("kg")}) }},
		{ErrThemeInvalid, func(p *Patch) { p.Theme = Set(new("dark")) }},
		{ErrWeekStartInvalid, func(p *Patch) { p.WeekStart = Set(new("sunday")) }},
		{ErrSleepWindowStartInvalid, func(p *Patch) { p.SleepWindowStart = Set(new(18)) }},
		{ErrStaleThresholdHoursInvalid, func(p *Patch) { p.StaleThresholdHours = Set(new(24)) }},
		{ErrGoalsInvalid, func(p *Patch) { p.Goals = Set(store.Goals{Steps: new(8_000)}) }},
		{ErrHeartRateInvalid, func(p *Patch) { p.HeartRate = Set(store.HeartRate{MaxHeartRate: new(190)}) }},
		{ErrTodayLayoutInvalid, func(p *Patch) { p.TodayLayout = Set(layout("steps")) }},
	} {
		require.ErrorIs(t, invalid.Validate(), step.want)
		step.fix(&invalid)
	}

	require.NoError(t, invalid.Validate())
}
