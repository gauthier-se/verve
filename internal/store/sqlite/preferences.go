package sqlite

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
	"github.com/gauthier-se/verve/internal/store/sqlite/sqlcgen"
)

// preferences implements store.PreferencesRepository.
type preferences struct {
	q   queries
	clk clock.Clock
}

func (r preferences) Get(ctx context.Context, userID int64) (store.Preferences, error) {
	row, err := r.q.read().GetPreferences(ctx, userID)
	if errors.Is(err, sql.ErrNoRows) {
		err = store.ErrNotFound
	}

	if err != nil {
		return store.Preferences{}, fmt.Errorf("get preferences of user %d: %w", userID, err)
	}

	prefs, err := preferencesOf(sqlcgen.UserPreference(row))
	if err != nil {
		return store.Preferences{}, fmt.Errorf("get preferences of user %d: %w", userID, err)
	}

	return prefs, nil
}

func (r preferences) Set(ctx context.Context, userID int64, prefs store.Preferences) (store.Preferences, error) {
	zoneBounds, err := encodeJSON(prefs.HeartRate.ZoneBounds)
	if err != nil {
		return store.Preferences{}, fmt.Errorf("set preferences of user %d: %w", userID, err)
	}

	todayLayout, err := encodeJSON(layoutColumnOf(prefs.TodayLayout))
	if err != nil {
		return store.Preferences{}, fmt.Errorf("set preferences of user %d: %w", userID, err)
	}

	var timezone *string
	if prefs.Timezone != "" {
		timezone = &prefs.Timezone
	}

	var row sqlcgen.UserPreference

	err = r.q.write(ctx, func(q *sqlcgen.Queries) error {
		var err error

		row, err = q.SetPreferences(ctx, sqlcgen.SetPreferencesParams{
			UserID:                     userID,
			Timezone:                   nullString(timezone),
			Language:                   nullString(prefs.Language),
			UnitSystem:                 nullString(prefs.UnitSystem),
			UnitWeight:                 nullString(prefs.Units.Weight),
			UnitDistance:               nullString(prefs.Units.Distance),
			UnitHeight:                 nullString(prefs.Units.Height),
			UnitEnergy:                 nullString(prefs.Units.Energy),
			UnitTemperature:            nullString(prefs.Units.Temperature),
			UnitElevation:              nullString(prefs.Units.Elevation),
			Theme:                      nullString(prefs.Theme),
			WeekStart:                  nullString(prefs.WeekStart),
			SleepWindowStart:           nullInt(prefs.SleepWindowStart),
			StaleThresholdHours:        nullInt(prefs.StaleThresholdHours),
			GoalSteps:                  nullInt(prefs.Goals.Steps),
			GoalSleepMinutes:           nullInt(prefs.Goals.SleepMinutes),
			GoalExerciseMinutesPerWeek: nullInt(prefs.Goals.ExerciseMinutesPerWeek),
			MaxHeartRate:               nullInt(prefs.HeartRate.MaxHeartRate),
			RestingHeartRate:           nullInt(prefs.HeartRate.RestingHeartRate),
			ZoneMethod:                 nullString(prefs.HeartRate.ZoneMethod),
			ZoneBounds:                 zoneBounds,
			TodayLayout:                todayLayout,
		})

		// The only foreign key of the preferences is their user.
		if isForeignKeyError(err) {
			return store.ErrNotFound
		}

		return err
	})
	if err != nil {
		return store.Preferences{}, fmt.Errorf("set preferences of user %d: %w", userID, err)
	}

	stored, err := preferencesOf(row)
	if err != nil {
		return store.Preferences{}, fmt.Errorf("set preferences of user %d: %w", userID, err)
	}

	return stored, nil
}

// todayCard is a card of the today_layout column.
type todayCard struct {
	Card   string `json:"card"`
	Hidden bool   `json:"hidden"`
}

// layoutColumnOf returns layout as the today_layout column holds it, nil for nil, so that no layout
// stays apart from a layout without cards.
func layoutColumnOf(layout []store.TodayCard) []todayCard {
	if layout == nil {
		return nil
	}

	cards := make([]todayCard, 0, len(layout))
	for _, card := range layout {
		cards = append(cards, todayCard(card))
	}

	return cards
}

// layoutOf returns the Today layout of the cards of the today_layout column, nil for nil.
func layoutOf(cards []todayCard) []store.TodayCard {
	if cards == nil {
		return nil
	}

	layout := make([]store.TodayCard, 0, len(cards))
	for _, card := range cards {
		layout = append(layout, store.TodayCard(card))
	}

	return layout
}

func preferencesOf(row sqlcgen.UserPreference) (store.Preferences, error) {
	zoneBounds, err := decodeJSON[[]int](row.ZoneBounds)
	if err != nil {
		return store.Preferences{}, fmt.Errorf("decode zone bounds: %w", err)
	}

	cards, err := decodeJSON[[]todayCard](row.TodayLayout)
	if err != nil {
		return store.Preferences{}, fmt.Errorf("decode today layout: %w", err)
	}

	return store.Preferences{
		Timezone:   row.Timezone.String,
		Language:   fromNullString(row.Language),
		UnitSystem: fromNullString(row.UnitSystem),
		Units: store.Units{
			Weight:      fromNullString(row.UnitWeight),
			Distance:    fromNullString(row.UnitDistance),
			Height:      fromNullString(row.UnitHeight),
			Energy:      fromNullString(row.UnitEnergy),
			Temperature: fromNullString(row.UnitTemperature),
			Elevation:   fromNullString(row.UnitElevation),
		},
		Theme:               fromNullString(row.Theme),
		WeekStart:           fromNullString(row.WeekStart),
		SleepWindowStart:    fromNullInt(row.SleepWindowStart),
		StaleThresholdHours: fromNullInt(row.StaleThresholdHours),
		Goals: store.Goals{
			Steps:                  fromNullInt(row.GoalSteps),
			SleepMinutes:           fromNullInt(row.GoalSleepMinutes),
			ExerciseMinutesPerWeek: fromNullInt(row.GoalExerciseMinutesPerWeek),
		},
		HeartRate: store.HeartRate{
			MaxHeartRate:     fromNullInt(row.MaxHeartRate),
			RestingHeartRate: fromNullInt(row.RestingHeartRate),
			ZoneMethod:       fromNullString(row.ZoneMethod),
			ZoneBounds:       zoneBounds,
		},
		TodayLayout: layoutOf(cards),
	}, nil
}

func nullString(v *string) sql.NullString {
	if v == nil {
		return sql.NullString{}
	}

	return sql.NullString{String: *v, Valid: true}
}

func fromNullString(v sql.NullString) *string {
	if !v.Valid {
		return nil
	}

	return &v.String
}

func nullInt(v *int) sql.NullInt64 {
	if v == nil {
		return sql.NullInt64{}
	}

	return sql.NullInt64{Int64: int64(*v), Valid: true}
}

func fromNullInt(v sql.NullInt64) *int {
	if !v.Valid {
		return nil
	}

	return new(int(v.Int64))
}

// encodeJSON returns the JSON column of list, NULL for nil.
func encodeJSON[T any](list []T) (sql.NullString, error) {
	if list == nil {
		return sql.NullString{}, nil
	}

	data, err := json.Marshal(list)
	if err != nil {
		return sql.NullString{}, err
	}

	return sql.NullString{String: string(data), Valid: true}, nil
}

// decodeJSON returns the value of the JSON column, the zero T when it is NULL.
func decodeJSON[T any](column sql.NullString) (T, error) {
	var value T
	if !column.Valid {
		return value, nil
	}

	err := json.Unmarshal([]byte(column.String), &value)

	return value, err
}
