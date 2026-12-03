package sqlitetest_test

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
	"github.com/gauthier-se/verve/internal/store/sqlite"
	"github.com/gauthier-se/verve/internal/store/sqlite/sqlitetest"
)

// now is the time of the fake clock of the stores of the tests.
var now = time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)

// Given a path with no file, when Open is called, then it returns a database on which every
// embedded migration is applied.
func TestOpen_NewPath_ReturnsAMigratedDatabase(t *testing.T) {
	t.Parallel()

	db := sqlitetest.Open(t, filepath.Join(t.TempDir(), "verve.db"))
	t.Cleanup(func() { require.NoError(t, db.Close(context.Background())) })

	status, err := sqlite.MigrationStatus(t.Context(), db)
	require.NoError(t, err)
	require.NotEmpty(t, status)

	for _, migration := range status {
		require.Falsef(t, migration.AppliedAt.IsZero(), "migration %d is pending", migration.Version)
	}
}

// Given a database written through a first Open, when Open is called again on its path, as a test
// does to restart on the same file, then the database keeps its rows.
func TestOpen_ExistingDatabase_KeepsItsRows(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "verve.db")

	first := sqlite.New(sqlitetest.Open(t, path), clock.NewFake(now))
	user, err := first.Users().Create(ctx, store.NewUser{Username: "alice", Role: store.RoleMember})
	require.NoError(t, err)
	require.NoError(t, first.Close(ctx))

	second := sqlite.New(sqlitetest.Open(t, path), clock.NewFake(now))
	t.Cleanup(func() { require.NoError(t, second.Close(context.Background())) })

	got, err := second.Users().Get(ctx, user.ID)
	require.NoError(t, err)
	require.Equal(t, "alice", got.Username)
}

// Given a database file without any migration, when Open is called on its path, then every
// embedded migration is applied to it.
func TestOpen_UnmigratedDatabase_MigratesItInPlace(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "verve.db")

	empty, err := sqlite.Open(t.Context(), path)
	require.NoError(t, err)
	require.NoError(t, empty.Close(t.Context()))

	db := sqlitetest.Open(t, path)
	t.Cleanup(func() { require.NoError(t, db.Close(context.Background())) })

	status, err := sqlite.MigrationStatus(t.Context(), db)
	require.NoError(t, err)
	require.NotEmpty(t, status)

	for _, migration := range status {
		require.Falsef(t, migration.AppliedAt.IsZero(), "migration %d is pending", migration.Version)
	}
}
