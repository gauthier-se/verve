package sqlite

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
)

// Given two users with a profile, when one user is deleted, then their row of user_profile is
// deleted with them and the other user keeps theirs. The contract of the repository is
// storetest.RunProfiles.
func TestProfile_DeletedWithTheirUser(t *testing.T) {
	t.Parallel()

	s, db := newTestStore(t, clock.NewFake(time.Date(2026, 12, 13, 9, 0, 0, 0, time.UTC)))
	ctx := t.Context()

	var ids []int64

	for _, username := range []string{"alice", "bob"} {
		user, err := s.Users().Create(ctx, store.NewUser{Username: username, Role: store.RoleMember})
		require.NoError(t, err)

		_, err = s.Profiles().Set(ctx, user.ID, store.Profile{Height: new(1.75)})
		require.NoError(t, err)

		ids = append(ids, user.ID)
	}

	_, err := db.Write().ExecContext(ctx, "DELETE FROM users WHERE id = ?", ids[0])
	require.NoError(t, err)

	for id, want := range map[int64]int{ids[0]: 0, ids[1]: 1} {
		var count int

		err := db.Read().QueryRowContext(ctx, "SELECT count(*) FROM user_profile WHERE user_id = ?", id).Scan(&count)
		require.NoError(t, err)
		require.Equal(t, want, count, "user %d", id)
	}
}

// Given a user without a profile, when Prefill stores no value, then they have no row of
// user_profile: a user has none until a value is stored.
func TestProfile_PrefillWithoutValue_StoresNoRow(t *testing.T) {
	t.Parallel()

	s, db := newTestStore(t, clock.NewFake(time.Date(2026, 12, 13, 9, 0, 0, 0, time.UTC)))
	ctx := t.Context()

	user, err := s.Users().Create(ctx, store.NewUser{Username: "alice", Role: store.RoleMember})
	require.NoError(t, err)

	require.NoError(t, s.Profiles().Prefill(ctx, user.ID, store.ProfilePrefill{}))

	var count int

	err = db.Read().QueryRowContext(ctx, "SELECT count(*) FROM user_profile WHERE user_id = ?", user.ID).Scan(&count)
	require.NoError(t, err)
	require.Zero(t, count)
}
