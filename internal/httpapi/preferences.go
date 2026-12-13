package httpapi

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"

	"github.com/danielgtaylor/huma/v2"

	"github.com/gauthier-se/verve/internal/preferences"
	"github.com/gauthier-se/verve/internal/store"
)

// preferenceRejections are the errors of preferences.Update and preferences.UpdateProfile for a
// preference or a value of the profile out of its list or range, whose messages are the codes of
// their 422 problems.
var preferenceRejections = []error{
	preferences.ErrTimezoneInvalid, preferences.ErrLanguageUnsupported, preferences.ErrUnitSystemInvalid,
	preferences.ErrUnitsInvalid, preferences.ErrThemeInvalid, preferences.ErrWeekStartInvalid,
	preferences.ErrSleepWindowStartInvalid, preferences.ErrStaleThresholdHoursInvalid,
	preferences.ErrGoalsInvalid, preferences.ErrHeartRateInvalid, preferences.ErrTodayLayoutInvalid,
	preferences.ErrDateOfBirthInvalid, preferences.ErrSexInvalid, preferences.ErrHeightInvalid,
}

// Preferences are the preferences of the user of a session, each null until they set it.
type Preferences struct {
	Timezone            *string     `json:"timezone" nullable:"true" example:"Europe/Paris" doc:"The IANA name of the timezone of the user, or null until they confirm one: their days are in UTC until then."`
	Language            *string     `json:"language" nullable:"true" enum:"en,fr" doc:"The language of the user, or null for the language of the browser when Verve supports it, else the default language of the instance, else English."`
	UnitSystem          *string     `json:"unitSystem" nullable:"true" enum:"metric,imperial" doc:"The unit system of the user, or null for the one of the region of the browser: imperial for the United States, Liberia and Myanmar, metric otherwise."`
	Units               Units       `json:"units" doc:"The overrides of the unit system, each null for the unit of the system."`
	Theme               *string     `json:"theme" nullable:"true" enum:"light,dark,system" doc:"The theme of the user, or null for system."`
	WeekStart           *string     `json:"weekStart" nullable:"true" enum:"monday,sunday" doc:"The first day of the weeks of the user, or null for monday."`
	SleepWindowStart    *int        `json:"sleepWindowStart" nullable:"true" example:"18" doc:"The hour, from 0 to 23, that starts the 24 hour window that assigns sleep to nights, or null for 18."`
	StaleThresholdHours *int        `json:"staleThresholdHours" nullable:"true" example:"24" doc:"The hours without data, from 1 to 168, after which an origin counts as stale, or null for 24."`
	Goals               Goals       `json:"goals" doc:"The goals of the user, each null for its default."`
	HeartRate           HeartRate   `json:"heartRate" doc:"The heart rate settings of the user, each null for its default."`
	TodayLayout         []TodayCard `json:"todayLayout" nullable:"true" doc:"The cards of the Today page in their order, or null for the default order without a hidden card. A card that the list leaves out shows after the listed ones."`
}

// Units are the overrides of the unit system of a user, each null for the unit of the system.
type Units struct {
	Weight      *string `json:"weight" nullable:"true" enum:"kg,lb,st" doc:"The unit of weights."`
	Distance    *string `json:"distance" nullable:"true" enum:"km,mi" doc:"The unit of distances."`
	Height      *string `json:"height" nullable:"true" enum:"cm,ftin" doc:"The unit of heights: ftin is feet and inches."`
	Energy      *string `json:"energy" nullable:"true" enum:"kcal,kJ" doc:"The unit of energy."`
	Temperature *string `json:"temperature" nullable:"true" enum:"degC,degF" doc:"The unit of temperatures."`
	Elevation   *string `json:"elevation" nullable:"true" enum:"m,ft" doc:"The unit of elevations."`
}

// Goals are the goals of a user, each null for its default.
type Goals struct {
	Steps                  *int `json:"steps" nullable:"true" example:"10000" doc:"The daily steps goal, or null for 10,000."`
	SleepMinutes           *int `json:"sleepMinutes" nullable:"true" example:"480" doc:"The sleep goal of a night in minutes, or null for 480."`
	ExerciseMinutesPerWeek *int `json:"exerciseMinutesPerWeek" nullable:"true" example:"150" doc:"The weekly exercise goal in minutes, or null for 150."`
}

// HeartRate are the heart rate settings of a user, each null for its default.
type HeartRate struct {
	MaxHeartRate     *int    `json:"maxHeartRate" nullable:"true" example:"190" doc:"The maximum heart rate in bpm, or null for the Tanaka estimate from the date of birth."`
	RestingHeartRate *int    `json:"restingHeartRate" nullable:"true" example:"55" doc:"The resting heart rate in bpm, or null for the median of the daily means of the last 30 days."`
	ZoneMethod       *string `json:"zoneMethod" nullable:"true" enum:"percent_max,karvonen,custom" doc:"How the zones are computed, or null for percent_max."`
	ZoneBounds       []int   `json:"zoneBounds" nullable:"true" example:"[50,60,70,80,90]" doc:"The 5 lower bounds of the zones, in percent, or in bpm for custom, or null for 50, 60, 70, 80 and 90 percent."`
}

// TodayCard is a card of the Today layout.
type TodayCard struct {
	Card   string `json:"card" example:"steps" doc:"The id of the card: steps, active_energy, exercise_minutes, resting_heart_rate, heart_rate_variability, sleep, weight, nutrition, last_workout or plan."`
	Hidden bool   `json:"hidden" doc:"True when the card is hidden."`
}

// TransformSchema adds null to the enums of the preferences, which take null.
func (Preferences) TransformSchema(_ huma.Registry, s *huma.Schema) *huma.Schema {
	return withNullEnums(s)
}

// TransformSchema adds null to the enums of the units, which take null.
func (Units) TransformSchema(_ huma.Registry, s *huma.Schema) *huma.Schema {
	return withNullEnums(s)
}

// TransformSchema adds null to the enum of the zone method, which takes null.
func (HeartRate) TransformSchema(_ huma.Registry, s *huma.Schema) *huma.Schema {
	return withNullEnums(s)
}

// withNullEnums adds null to the enum of each nullable property of s: Huma leaves it out, so that
// the generated client would type the property without null.
func withNullEnums(s *huma.Schema) *huma.Schema {
	for _, property := range s.Properties {
		if property.Nullable && len(property.Enum) > 0 && !slices.Contains(property.Enum, nil) {
			property.Enum = append(property.Enum, nil)
		}
	}

	return s
}

// UnitsInput are the overrides of the unit system that a PATCH stores, each left out or null for the
// unit of the system.
type UnitsInput struct {
	Weight      *string `json:"weight,omitempty" nullable:"true" doc:"kg, lb or st."`
	Distance    *string `json:"distance,omitempty" nullable:"true" doc:"km or mi."`
	Height      *string `json:"height,omitempty" nullable:"true" doc:"cm or ftin, for feet and inches."`
	Energy      *string `json:"energy,omitempty" nullable:"true" doc:"kcal or kJ."`
	Temperature *string `json:"temperature,omitempty" nullable:"true" doc:"degC or degF."`
	Elevation   *string `json:"elevation,omitempty" nullable:"true" doc:"m or ft."`
}

// GoalsInput are the goals that a PATCH stores, each left out or null for its default.
type GoalsInput struct {
	Steps                  *int `json:"steps,omitempty" nullable:"true" doc:"The daily steps goal, from 1 to 100,000."`
	SleepMinutes           *int `json:"sleepMinutes,omitempty" nullable:"true" doc:"The sleep goal of a night in minutes, from 60 to 960."`
	ExerciseMinutesPerWeek *int `json:"exerciseMinutesPerWeek,omitempty" nullable:"true" doc:"The weekly exercise goal in minutes, from 1 to 3,000."`
}

// HeartRateInput are the heart rate settings that a PATCH stores, each left out or null for its
// default.
type HeartRateInput struct {
	MaxHeartRate     *int    `json:"maxHeartRate,omitempty" nullable:"true" doc:"The maximum heart rate in bpm, from 100 to 240."`
	RestingHeartRate *int    `json:"restingHeartRate,omitempty" nullable:"true" doc:"The resting heart rate in bpm, from 30 to 120."`
	ZoneMethod       *string `json:"zoneMethod,omitempty" nullable:"true" doc:"percent_max, karvonen or custom, which needs zoneBounds."`
	ZoneBounds       []int   `json:"zoneBounds,omitempty" nullable:"true" doc:"The 5 lower bounds of the zones, strictly increasing whole numbers: from 1 to 100 percent, or from 30 to 240 bpm for custom."`
}

// preferencesOutput is the response of the preferences operations.
type preferencesOutput struct {
	Body Preferences
}

// updatePreferencesInput is the input of PATCH /api/v1/account/preferences. A value out of its list
// or range is refused with the code of its field rather than by the schema, which leaves the values
// out.
type updatePreferencesInput struct {
	Body struct {
		Timezone            Optional[string]         `json:"timezone,omitempty" doc:"The IANA name of the timezone of the user, such as Europe/Paris, or null for none, which is UTC. Any other answers 422 timezone_invalid."`
		Language            Optional[string]         `json:"language,omitempty" doc:"en or fr. Any other answers 422 language_unsupported."`
		UnitSystem          Optional[string]         `json:"unitSystem,omitempty" doc:"metric or imperial. Any other answers 422 unit_system_invalid."`
		Units               Optional[UnitsInput]     `json:"units,omitempty" doc:"The overrides of the unit system, which replace the stored ones as a whole. A unit out of its dimension answers 422 units_invalid."`
		Theme               Optional[string]         `json:"theme,omitempty" doc:"light, dark or system. Any other answers 422 theme_invalid."`
		WeekStart           Optional[string]         `json:"weekStart,omitempty" doc:"monday or sunday. Any other answers 422 week_start_invalid."`
		SleepWindowStart    Optional[int]            `json:"sleepWindowStart,omitempty" doc:"A whole hour from 0 to 23. Any other answers 422 sleep_window_start_invalid."`
		StaleThresholdHours Optional[int]            `json:"staleThresholdHours,omitempty" doc:"A whole number of hours from 1 to 168. Any other answers 422 stale_threshold_hours_invalid."`
		Goals               Optional[GoalsInput]     `json:"goals,omitempty" doc:"The goals, which replace the stored ones as a whole. A goal out of its range answers 422 goals_invalid."`
		HeartRate           Optional[HeartRateInput] `json:"heartRate,omitempty" doc:"The heart rate settings, which replace the stored ones as a whole. A value out of its list or range answers 422 heart_rate_invalid."`
		TodayLayout         Optional[[]TodayCard]    `json:"todayLayout,omitempty" doc:"The cards of the Today page in their order. An unknown or repeated card answers 422 today_layout_invalid."`
	}
}

// registerPreferences registers GET and PATCH /api/v1/account/preferences, which read and change the
// preferences of the user of the session in st. A change of timezone recomputes the aggregates of
// the user with recomputer.
func registerPreferences(api huma.API, st store.Store, recomputer preferences.Recomputer) {
	huma.Register(api, huma.Operation{
		OperationID: "get-preferences",
		Method:      http.MethodGet,
		Path:        "/api/v1/account/preferences",
		Summary:     "Get the preferences of the current user",
		Description: "Returns every preference of the user of the session, each null until they set it, so that a " +
			"default is told from a choice.",
		Tags:     []string{"Account"},
		Security: sessionSecurity(),
		Errors:   []int{http.StatusUnauthorized},
	}, func(ctx context.Context, _ *struct{}) (*preferencesOutput, error) {
		principal, err := requireUser(ctx)
		if err != nil {
			return nil, err
		}

		prefs, err := st.Preferences().Get(ctx, principal.UserID)
		if err != nil {
			return nil, preferencesError("get preferences", err)
		}

		return &preferencesOutput{Body: preferencesOf(prefs)}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "update-preferences",
		Method:      http.MethodPatch,
		Path:        "/api/v1/account/preferences",
		Summary:     "Change the preferences of the current user",
		Description: "Changes the preferences given in the body, keeps the ones left out, unsets the ones given " +
			"as null, and returns the preferences. units, goals and heartRate replace the stored objects as a " +
			"whole. A value out of its list or range answers 422 with the code of its field, the first in the " +
			"order timezone, language, unitSystem, units, theme, weekStart, sleepWindowStart, " +
			"staleThresholdHours, goals, heartRate, todayLayout when several are invalid, and changes nothing. A change of timezone recomputes " +
			"the hourly and daily values.",
		Tags:     []string{"Account"},
		Security: sessionSecurity(),
		Errors:   []int{http.StatusUnauthorized, http.StatusUnprocessableEntity},
	}, func(ctx context.Context, in *updatePreferencesInput) (*preferencesOutput, error) {
		principal, err := requireUser(ctx)
		if err != nil {
			return nil, err
		}

		body := in.Body

		prefs, err := preferences.Update(ctx, st, recomputer, principal.UserID, preferences.Patch{
			Timezone:            fieldOf(body.Timezone),
			Language:            fieldOf(body.Language),
			UnitSystem:          fieldOf(body.UnitSystem),
			Units:               objectOf(body.Units, unitsOf),
			Theme:               fieldOf(body.Theme),
			WeekStart:           fieldOf(body.WeekStart),
			SleepWindowStart:    fieldOf(body.SleepWindowStart),
			StaleThresholdHours: fieldOf(body.StaleThresholdHours),
			Goals:               objectOf(body.Goals, goalsOf),
			HeartRate:           objectOf(body.HeartRate, heartRateOf),
			TodayLayout:         objectOf(body.TodayLayout, storeLayoutOf),
		})
		if err != nil {
			return nil, preferencesError("update preferences", err)
		}

		return &preferencesOutput{Body: preferencesOf(prefs)}, nil
	})
}

// preferencesError returns the problem of the error of an operation on the preferences or the
// profile: 422 with the code of a value out of its list or range, 401 for a user deleted since the
// session lookup, and the error, as the error of action, otherwise.
func preferencesError(action string, err error) error {
	for _, rejected := range preferenceRejections {
		if errors.Is(err, rejected) {
			return codedProblem(http.StatusUnprocessableEntity, rejected)
		}
	}

	if errors.Is(err, store.ErrNotFound) {
		return huma.NewError(http.StatusUnauthorized, "")
	}

	return fmt.Errorf("%s: %w", action, err)
}

// fieldOf returns the preference of a patch that field changes: left out keeps it, and null unsets
// it.
func fieldOf[T any](field Optional[T]) preferences.Field[*T] {
	if !field.Sent {
		return preferences.Field[*T]{}
	}

	return preferences.Set(field.Value)
}

// objectOf returns the preference of a patch that field changes, converted by convert: left out
// keeps it, and null unsets it, as the zero S.
func objectOf[T, S any](field Optional[T], convert func(T) S) preferences.Field[S] {
	if !field.Sent {
		return preferences.Field[S]{}
	}

	var value S
	if field.Value != nil {
		value = convert(*field.Value)
	}

	return preferences.Set(value)
}

func unitsOf(u UnitsInput) store.Units {
	return store.Units(u)
}

func goalsOf(g GoalsInput) store.Goals {
	return store.Goals(g)
}

func heartRateOf(hr HeartRateInput) store.HeartRate {
	return store.HeartRate(hr)
}

// storeLayoutOf returns the cards of a body as a Today layout, nil for nil, so that a layout
// without cards stays apart from no layout.
func storeLayoutOf(cards []TodayCard) []store.TodayCard {
	if cards == nil {
		return nil
	}

	layout := make([]store.TodayCard, 0, len(cards))
	for _, card := range cards {
		layout = append(layout, store.TodayCard(card))
	}

	return layout
}

// apiLayoutOf returns a Today layout as the API describes it, nil for nil.
func apiLayoutOf(layout []store.TodayCard) []TodayCard {
	if layout == nil {
		return nil
	}

	cards := make([]TodayCard, 0, len(layout))
	for _, card := range layout {
		cards = append(cards, TodayCard(card))
	}

	return cards
}

// preferencesOf returns prefs as the API describes the preferences.
func preferencesOf(prefs store.Preferences) Preferences {
	return Preferences{
		Timezone:            timezoneOf(prefs),
		Language:            prefs.Language,
		UnitSystem:          prefs.UnitSystem,
		Units:               Units(prefs.Units),
		Theme:               prefs.Theme,
		WeekStart:           prefs.WeekStart,
		SleepWindowStart:    prefs.SleepWindowStart,
		StaleThresholdHours: prefs.StaleThresholdHours,
		Goals:               Goals(prefs.Goals),
		HeartRate:           HeartRate(prefs.HeartRate),
		TodayLayout:         apiLayoutOf(prefs.TodayLayout),
	}
}

// timezoneOf returns the timezone of prefs as the API describes it, nil for none.
func timezoneOf(prefs store.Preferences) *string {
	if prefs.Timezone == "" {
		return nil
	}

	return &prefs.Timezone
}
