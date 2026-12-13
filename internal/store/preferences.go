package store

import "context"

// Preferences are the settings of a user that drive display and calculations (User preferences and
// profile). A user who set none has the zero Preferences: each preference is nil, or empty, until
// they set it, and takes its default on read. preferences.Patch checks the values.
type Preferences struct {
	// Timezone is the IANA name of the timezone of the user, such as Europe/Paris, or empty until
	// they confirm one.
	Timezone string
	// Language is en or fr.
	Language *string
	// UnitSystem is metric or imperial, and Units its overrides.
	UnitSystem *string
	Units      Units
	// Theme is light, dark or system.
	Theme *string
	// WeekStart is monday or sunday.
	WeekStart *string
	// SleepWindowStart is the hour, from 0 to 23, that starts the window of the sleep nights.
	SleepWindowStart *int
	// StaleThresholdHours is the hours without data after which an origin counts as stale.
	StaleThresholdHours *int
	Goals               Goals
	HeartRate           HeartRate
	// TodayLayout is the ordered list of the cards of the Today page, nil until the user sets one.
	TodayLayout []TodayCard
}

// Units are the overrides of the unit system of a user, each the unit of a dimension.
type Units struct {
	// Weight is kg, lb or st.
	Weight *string
	// Distance is km or mi.
	Distance *string
	// Height is cm or ftin.
	Height *string
	// Energy is kcal or kJ.
	Energy *string
	// Temperature is degC or degF.
	Temperature *string
	// Elevation is m or ft.
	Elevation *string
}

// Goals are the goals of a user used across pages.
type Goals struct {
	// Steps is the daily steps goal.
	Steps *int
	// SleepMinutes is the sleep goal of a night, in minutes.
	SleepMinutes *int
	// ExerciseMinutesPerWeek is the weekly exercise goal, in minutes.
	ExerciseMinutesPerWeek *int
}

// HeartRate are the heart rate settings of a user, in bpm.
type HeartRate struct {
	MaxHeartRate     *int
	RestingHeartRate *int
	// ZoneMethod is percent_max, karvonen or custom.
	ZoneMethod *string
	// ZoneBounds are the 5 lower bounds of the zones, in percent, or in bpm for custom, nil until
	// the user sets them.
	ZoneBounds []int
}

// TodayCard is a card of the Today layout of a user, named by its id.
type TodayCard struct {
	Card   string
	Hidden bool
}

// PreferencesRepository stores the preferences of the users. They are deleted with their user.
type PreferencesRepository interface {
	// Get returns the preferences of the user of userID, or ErrNotFound when no user has userID.
	Get(ctx context.Context, userID int64) (Preferences, error)
	// SetTimezone replaces the timezone of the user of userID, keeps their other preferences, and
	// returns their preferences, or returns ErrNotFound when no user has userID.
	SetTimezone(ctx context.Context, userID int64, timezone string) (Preferences, error)
	// Set replaces every preference of the user of userID with prefs, unsetting those that prefs
	// leaves unset, and returns their preferences, or returns ErrNotFound when no user has userID.
	Set(ctx context.Context, userID int64, prefs Preferences) (Preferences, error)
}
