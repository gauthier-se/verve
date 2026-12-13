package storetest

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
)

// preferencesTime is when the users of the suite are created.
var preferencesTime = time.Date(2026, 11, 6, 9, 0, 0, 0, time.UTC)

// requirePreferences checks that the user of userID has the preferences want.
func requirePreferences(ctx context.Context, t *testing.T, preferences store.PreferencesRepository, userID int64,
	want store.Preferences,
) {
	t.Helper()

	got, err := preferences.Get(ctx, userID)
	require.NoError(t, err)
	require.Equal(t, want, got)
}

// RunPreferences runs the PreferencesRepository contract against the stores returned by newStore.
func RunPreferences(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given a new user, then Get returns their preferences without any.
	t.Run("GetOnANewUserReturnsNoPreference", func(t *testing.T) {
		t.Parallel()

		s := newStore(t, clock.NewFake(preferencesTime))
		ctx := t.Context()
		user := mustCreateUser(ctx, t, s.Users(), newUser("alice", ""))

		requirePreferences(ctx, t, s.Preferences(), user.ID, store.Preferences{})
	})

	// Given Set, then it returns the preferences as stored, Get returns them, and the other users
	// keep none. Given Set again, then the preferences are replaced, those it leaves unset included.
	t.Run("SetReplacesThePreferencesOfTheUser", func(t *testing.T) {
		t.Parallel()

		s := newStore(t, clock.NewFake(preferencesTime))
		ctx := t.Context()
		alice := mustCreateUser(ctx, t, s.Users(), newUser("alice", ""))
		bob := mustCreateUser(ctx, t, s.Users(), newUser("bob", ""))

		first := store.Preferences{
			Timezone: "Europe/Paris", Theme: new("dark"), Goals: store.Goals{Steps: new(8_000)},
			HeartRate:   store.HeartRate{ZoneBounds: []int{50, 60, 70, 80, 90}},
			TodayLayout: []store.TodayCard{{Card: "sleep"}, {Card: "steps", Hidden: true}},
		}

		set, err := s.Preferences().Set(ctx, alice.ID, first)
		require.NoError(t, err)
		require.Equal(t, first, set)

		requirePreferences(ctx, t, s.Preferences(), alice.ID, first)
		requirePreferences(ctx, t, s.Preferences(), bob.ID, store.Preferences{})

		second := store.Preferences{Timezone: "America/New_York", Goals: store.Goals{SleepMinutes: new(420)}}

		set, err = s.Preferences().Set(ctx, alice.ID, second)
		require.NoError(t, err)
		require.Equal(t, second, set)

		requirePreferences(ctx, t, s.Preferences(), alice.ID, second)
	})

	// Given a user id that no account has, then Get and Set return store.ErrNotFound.
	t.Run("MissingUserReturnsErrNotFound", func(t *testing.T) {
		t.Parallel()

		s := newStore(t, clock.NewFake(preferencesTime))
		ctx := t.Context()

		_, err := s.Preferences().Get(ctx, 42)
		require.ErrorIs(t, err, store.ErrNotFound)

		_, err = s.Preferences().Set(ctx, 42, store.Preferences{Timezone: "Europe/Paris"})
		require.ErrorIs(t, err, store.ErrNotFound)
	})

	// Given preferences set through the repositories of WithTx, when the transaction rolls back, then
	// the user has none.
	t.Run("RolledBackTransactionLeavesNoPreference", func(t *testing.T) {
		t.Parallel()

		s := newStore(t, clock.NewFake(preferencesTime))
		ctx := t.Context()
		user := mustCreateUser(ctx, t, s.Users(), newUser("alice", ""))
		errRollback := errors.New("roll back")

		err := s.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
			prefs := store.Preferences{Timezone: "Europe/Paris", Language: new("fr")}

			_, err := tx.Preferences().Set(ctx, user.ID, prefs)
			require.NoError(t, err)
			requirePreferences(ctx, t, tx.Preferences(), user.ID, prefs)

			return errRollback
		})
		require.ErrorIs(t, err, errRollback)

		requirePreferences(ctx, t, s.Preferences(), user.ID, store.Preferences{})
	})
}
