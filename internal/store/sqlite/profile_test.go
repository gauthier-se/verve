package sqlite

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
)

// newProfileTest returns a store with the users alice and bob, and the database under it.
func newProfileTest(t *testing.T) (store.Store, *DB, store.User, store.User) {
	t.Helper()

	s, db := newTestStore(t, clock.NewFake(time.Date(2026, 12, 13, 9, 0, 0, 0, time.UTC)))

	alice, err := s.Users().Create(t.Context(), store.NewUser{Username: "alice", Role: store.RoleMember})
	require.NoError(t, err)

	bob, err := s.Users().Create(t.Context(), store.NewUser{Username: "bob", Role: store.RoleMember})
	require.NoError(t, err)

	return s, db, alice, bob
}

// requireProfile checks that the user of userID has the profile want.
func requireProfile(t *testing.T, s store.Store, userID int64, want store.Profile) {
	t.Helper()

	got, err := s.Profiles().Get(t.Context(), userID)
	require.NoError(t, err)
	require.Equal(t, want, got)
}

// profileRows returns the number of rows of user_profile of the user of userID.
func profileRows(t *testing.T, db *DB, userID int64) int {
	t.Helper()

	var count int
	require.NoError(t, db.Read().QueryRowContext(t.Context(),
		"SELECT count(*) FROM user_profile WHERE user_id = ?", userID).Scan(&count))

	return count
}

// everyProfileValue returns a profile with every value: a date of birth of Apple Health, a sex and
// a height of the user.
func everyProfileValue() store.Profile {
	return store.Profile{
		DateOfBirth: &store.ProfileField[time.Time]{
			Value: time.Date(1989, 4, 12, 0, 0, 0, 0, time.UTC), Origin: store.ProfileAppleHealth,
		},
		Sex:    &store.ProfileField[string]{Value: "female", Origin: store.ProfileUser},
		Height: new(1.72),
	}
}

// Given a new user, then Get returns a profile without any value, and the user has no row of
// user_profile.
func TestProfile_NewUserHasNoValue(t *testing.T) {
	t.Parallel()

	s, db, alice, _ := newProfileTest(t)

	requireProfile(t, s, alice.ID, store.Profile{})
	require.Zero(t, profileRows(t, db, alice.ID))
}

// Given every value, each with its origin, then Set stores them and returns them as stored, Get
// returns them, the date of birth as a date, and the other users keep none.
func TestProfile_ValuesAndOriginsRoundTrip(t *testing.T) {
	t.Parallel()

	s, _, alice, bob := newProfileTest(t)

	set, err := s.Profiles().Set(t.Context(), alice.ID, everyProfileValue())
	require.NoError(t, err)
	require.Equal(t, everyProfileValue(), set)

	requireProfile(t, s, alice.ID, everyProfileValue())
	requireProfile(t, s, bob.ID, store.Profile{})

	other := store.Profile{
		DateOfBirth: &store.ProfileField[time.Time]{
			Value: time.Date(1900, 1, 1, 0, 0, 0, 0, time.UTC), Origin: store.ProfileUser,
		},
		Sex: &store.ProfileField[string]{Value: "not_specified", Origin: store.ProfileAppleHealth},
	}

	set, err = s.Profiles().Set(t.Context(), alice.ID, other)
	require.NoError(t, err)
	require.Equal(t, other, set)

	requireProfile(t, s, alice.ID, other)
}

// Given a user with a value of Apple Health and values of the user, when Set leaves the values of
// the user out, then they are unset and the value of Apple Health stays with its origin, so that
// clearing a value of the user gives the field back to Apple Health (criterion 4). Given Set without
// any value, then the profile has none.
func TestProfile_SetUnsetsTheValuesLeftOut(t *testing.T) {
	t.Parallel()

	s, _, alice, _ := newProfileTest(t)

	_, err := s.Profiles().Set(t.Context(), alice.ID, everyProfileValue())
	require.NoError(t, err)

	fromAppleHealth := store.Profile{DateOfBirth: everyProfileValue().DateOfBirth}

	set, err := s.Profiles().Set(t.Context(), alice.ID, fromAppleHealth)
	require.NoError(t, err)
	require.Equal(t, fromAppleHealth, set)

	requireProfile(t, s, alice.ID, fromAppleHealth)

	_, err = s.Profiles().Set(t.Context(), alice.ID, store.Profile{})
	require.NoError(t, err)

	requireProfile(t, s, alice.ID, store.Profile{})
}

// Given a user id that no account has, then Get and Set return store.ErrNotFound.
func TestProfile_MissingUserReturnsErrNotFound(t *testing.T) {
	t.Parallel()

	s, _, _, _ := newProfileTest(t)

	_, err := s.Profiles().Get(t.Context(), 42)
	require.ErrorIs(t, err, store.ErrNotFound)

	_, err = s.Profiles().Set(t.Context(), 42, everyProfileValue())
	require.ErrorIs(t, err, store.ErrNotFound)
}

// Given two users with a profile, when one user is deleted, then their row of user_profile is
// deleted with them and the other user keeps theirs.
func TestProfile_DeletedWithTheirUser(t *testing.T) {
	t.Parallel()

	s, db, alice, bob := newProfileTest(t)

	for _, user := range []store.User{alice, bob} {
		_, err := s.Profiles().Set(t.Context(), user.ID, everyProfileValue())
		require.NoError(t, err)
	}

	_, err := db.Write().ExecContext(t.Context(), "DELETE FROM users WHERE id = ?", alice.ID)
	require.NoError(t, err)

	require.Zero(t, profileRows(t, db, alice.ID))
	require.Equal(t, 1, profileRows(t, db, bob.ID))
}
