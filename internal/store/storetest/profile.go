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

// profileTime is when the users of the suite are created.
var profileTime = time.Date(2026, 12, 13, 9, 0, 0, 0, time.UTC)

// requireProfile checks that the user of userID has the profile want.
func requireProfile(ctx context.Context, t *testing.T, profiles store.ProfileRepository, userID int64, want store.Profile) {
	t.Helper()

	got, err := profiles.Get(ctx, userID)
	require.NoError(t, err)
	require.Equal(t, want, got)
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

// RunProfiles runs the ProfileRepository contract against the stores returned by newStore.
func RunProfiles(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given a new user, then Get returns a profile without any value.
	t.Run("GetOnANewUserReturnsNoValue", func(t *testing.T) {
		t.Parallel()

		s := newStore(t, clock.NewFake(profileTime))
		ctx := t.Context()
		user := mustCreateUser(ctx, t, s.Users(), newUser("alice", ""))

		requireProfile(ctx, t, s.Profiles(), user.ID, store.Profile{})
	})

	// Given every value, each with its origin, then Set stores them and returns them as stored, Get
	// returns them, the date of birth as a date, and the other users keep none. Given Set again, then
	// the values and their origins are replaced.
	t.Run("ValuesAndOriginsRoundTrip", func(t *testing.T) {
		t.Parallel()

		s := newStore(t, clock.NewFake(profileTime))
		ctx := t.Context()
		alice := mustCreateUser(ctx, t, s.Users(), newUser("alice", ""))
		bob := mustCreateUser(ctx, t, s.Users(), newUser("bob", ""))

		set, err := s.Profiles().Set(ctx, alice.ID, everyProfileValue())
		require.NoError(t, err)
		require.Equal(t, everyProfileValue(), set)

		requireProfile(ctx, t, s.Profiles(), alice.ID, everyProfileValue())
		requireProfile(ctx, t, s.Profiles(), bob.ID, store.Profile{})

		other := store.Profile{
			DateOfBirth: &store.ProfileField[time.Time]{
				Value: time.Date(1900, 1, 1, 0, 0, 0, 0, time.UTC), Origin: store.ProfileUser,
			},
			Sex: &store.ProfileField[string]{Value: "not_specified", Origin: store.ProfileAppleHealth},
		}

		set, err = s.Profiles().Set(ctx, alice.ID, other)
		require.NoError(t, err)
		require.Equal(t, other, set)

		requireProfile(ctx, t, s.Profiles(), alice.ID, other)
	})

	// Given a user with a value of Apple Health and values of the user, when Set leaves the values of
	// the user out, then they are unset and the value of Apple Health stays with its origin, so that
	// clearing a value of the user gives the field back to Apple Health (criterion 4). Given Set
	// without any value, then the profile has none.
	t.Run("SetUnsetsTheValuesLeftOut", func(t *testing.T) {
		t.Parallel()

		s := newStore(t, clock.NewFake(profileTime))
		ctx := t.Context()
		user := mustCreateUser(ctx, t, s.Users(), newUser("alice", ""))

		_, err := s.Profiles().Set(ctx, user.ID, everyProfileValue())
		require.NoError(t, err)

		fromAppleHealth := store.Profile{DateOfBirth: everyProfileValue().DateOfBirth}

		set, err := s.Profiles().Set(ctx, user.ID, fromAppleHealth)
		require.NoError(t, err)
		require.Equal(t, fromAppleHealth, set)

		requireProfile(ctx, t, s.Profiles(), user.ID, fromAppleHealth)

		_, err = s.Profiles().Set(ctx, user.ID, store.Profile{})
		require.NoError(t, err)

		requireProfile(ctx, t, s.Profiles(), user.ID, store.Profile{})
	})

	// Given a user id that no account has, then Get and Set return store.ErrNotFound.
	t.Run("MissingUserReturnsErrNotFound", func(t *testing.T) {
		t.Parallel()

		s := newStore(t, clock.NewFake(profileTime))
		ctx := t.Context()

		_, err := s.Profiles().Get(ctx, 42)
		require.ErrorIs(t, err, store.ErrNotFound)

		_, err = s.Profiles().Set(ctx, 42, everyProfileValue())
		require.ErrorIs(t, err, store.ErrNotFound)
	})

	// Given a profile set through the repositories of WithTx, when the transaction rolls back, then
	// the user has no value.
	t.Run("RolledBackTransactionLeavesNoValue", func(t *testing.T) {
		t.Parallel()

		s := newStore(t, clock.NewFake(profileTime))
		ctx := t.Context()
		user := mustCreateUser(ctx, t, s.Users(), newUser("alice", ""))
		errRollback := errors.New("roll back")

		err := s.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
			_, err := tx.Profiles().Set(ctx, user.ID, everyProfileValue())
			require.NoError(t, err)
			requireProfile(ctx, t, tx.Profiles(), user.ID, everyProfileValue())

			return errRollback
		})
		require.ErrorIs(t, err, errRollback)

		requireProfile(ctx, t, s.Profiles(), user.ID, store.Profile{})
	})
}
