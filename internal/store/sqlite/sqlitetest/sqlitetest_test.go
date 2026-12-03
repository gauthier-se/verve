package sqlitetest_test

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/store/sqlite"
	"github.com/gauthier-se/verve/internal/store/sqlite/sqlitetest"
)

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
