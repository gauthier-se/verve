package sqlite

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
)

// Given two users with a timezone, when one user is deleted, then their preferences are deleted with
// them and the other user keeps theirs. No repository deletes a user yet, so the test deletes the
// row as the deletion of accounts will.
func TestPreferences_DeletedWithTheirUser(t *testing.T) {
	t.Parallel()

	s, db := newTestStore(t, clock.NewFake(time.Date(2026, 11, 6, 9, 0, 0, 0, time.UTC)))
	ctx := t.Context()

	var ids []int64

	for _, username := range []string{"alice", "bob"} {
		user, err := s.Users().Create(ctx, store.NewUser{Username: username, Role: store.RoleMember})
		require.NoError(t, err)

		_, err = s.Preferences().SetTimezone(ctx, user.ID, "Europe/Paris")
		require.NoError(t, err)

		ids = append(ids, user.ID)
	}

	_, err := db.Write().ExecContext(ctx, "DELETE FROM users WHERE id = ?", ids[0])
	require.NoError(t, err)

	for id, want := range map[int64]int{ids[0]: 0, ids[1]: 1} {
		var count int

		err := db.Read().QueryRowContext(ctx, "SELECT count(*) FROM user_preferences WHERE user_id = ?", id).Scan(&count)
		require.NoError(t, err)
		require.Equal(t, want, count, "user %d", id)
	}
}

// everyPreference returns preferences with every field set.
func everyPreference() store.Preferences {
	return store.Preferences{
		Timezone:   "Europe/Paris",
		Language:   new("fr"),
		UnitSystem: new("imperial"),
		Units: store.Units{
			Weight: new("st"), Distance: new("km"), Height: new("cm"), Energy: new("kJ"),
			Temperature: new("degC"), Elevation: new("m"),
		},
		Theme:               new("dark"),
		WeekStart:           new("sunday"),
		SleepWindowStart:    new(0),
		StaleThresholdHours: new(168),
		Goals:               store.Goals{Steps: new(8_000), SleepMinutes: new(450), ExerciseMinutesPerWeek: new(200)},
		HeartRate: store.HeartRate{
			MaxHeartRate: new(190), RestingHeartRate: new(52), ZoneMethod: new("custom"),
			ZoneBounds: []int{110, 130, 150, 170, 185},
		},
		TodayLayout: []store.TodayCard{{Card: "sleep"}, {Card: "steps", Hidden: true}, {Card: "plan"}},
	}
}

// Given every preference, then Set stores them, returns them as stored, and Get returns them, the
// zone bounds and the cards in their order. The other users keep none.
func TestPreferences_EveryFieldRoundTrips(t *testing.T) {
	t.Parallel()

	s, _ := newTestStore(t, clock.NewFake(time.Date(2026, 11, 6, 9, 0, 0, 0, time.UTC)))
	ctx := t.Context()

	alice, err := s.Users().Create(ctx, store.NewUser{Username: "alice", Role: store.RoleMember})
	require.NoError(t, err)

	bob, err := s.Users().Create(ctx, store.NewUser{Username: "bob", Role: store.RoleMember})
	require.NoError(t, err)

	set, err := s.Preferences().Set(ctx, alice.ID, everyPreference())
	require.NoError(t, err)
	require.Equal(t, everyPreference(), set)

	got, err := s.Preferences().Get(ctx, alice.ID)
	require.NoError(t, err)
	require.Equal(t, everyPreference(), got)

	got, err = s.Preferences().Get(ctx, bob.ID)
	require.NoError(t, err)
	require.Equal(t, store.Preferences{}, got)
}

// Given a user with every preference, when Set stores preferences without some of them, then those
// are unset, and an object is replaced as a whole: its fields left out are unset (criterion 3). A
// Today layout without cards stays an empty list, apart from no layout.
func TestPreferences_SetUnsetsThePreferencesLeftOut(t *testing.T) {
	t.Parallel()

	s, _ := newTestStore(t, clock.NewFake(time.Date(2026, 11, 6, 9, 0, 0, 0, time.UTC)))
	ctx := t.Context()

	user, err := s.Users().Create(ctx, store.NewUser{Username: "alice", Role: store.RoleMember})
	require.NoError(t, err)

	_, err = s.Preferences().Set(ctx, user.ID, everyPreference())
	require.NoError(t, err)

	fewer := store.Preferences{
		Units:       store.Units{Energy: new("kcal")},
		Goals:       store.Goals{SleepMinutes: new(480)},
		HeartRate:   store.HeartRate{ZoneBounds: []int{50, 60, 70, 80, 90}},
		TodayLayout: []store.TodayCard{},
	}

	set, err := s.Preferences().Set(ctx, user.ID, fewer)
	require.NoError(t, err)
	require.Equal(t, fewer, set)

	got, err := s.Preferences().Get(ctx, user.ID)
	require.NoError(t, err)
	require.Equal(t, fewer, got)

	_, err = s.Preferences().Set(ctx, user.ID, store.Preferences{})
	require.NoError(t, err)

	got, err = s.Preferences().Get(ctx, user.ID)
	require.NoError(t, err)
	require.Equal(t, store.Preferences{}, got)
}

// Given a user id that no account has, then Set returns store.ErrNotFound. Given SetTimezone after
// Set, then only the timezone changes.
func TestPreferences_SetOfAMissingUserAndSetTimezoneKeepsTheOthers(t *testing.T) {
	t.Parallel()

	s, _ := newTestStore(t, clock.NewFake(time.Date(2026, 11, 6, 9, 0, 0, 0, time.UTC)))
	ctx := t.Context()

	_, err := s.Preferences().Set(ctx, 42, everyPreference())
	require.ErrorIs(t, err, store.ErrNotFound)

	user, err := s.Users().Create(ctx, store.NewUser{Username: "alice", Role: store.RoleMember})
	require.NoError(t, err)

	_, err = s.Preferences().Set(ctx, user.ID, everyPreference())
	require.NoError(t, err)

	want := everyPreference()
	want.Timezone = "Asia/Tokyo"

	got, err := s.Preferences().SetTimezone(ctx, user.ID, "Asia/Tokyo")
	require.NoError(t, err)
	require.Equal(t, want, got)
}
