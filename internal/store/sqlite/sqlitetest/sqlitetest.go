// Package sqlitetest gives tests a migrated SQLite database without applying every migration in
// every test: the race detector makes the migrations the largest part of most database tests.
package sqlitetest

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/store/sqlite"
)

// dbFilePerm is the permission of the database file, as sqlite.Open creates it.
const dbFilePerm = 0o600

// template returns the file of a database on which every migration is applied, built once per
// test binary.
var template = sync.OnceValues(func() ([]byte, error) {
	ctx := context.Background()

	dir, err := os.MkdirTemp("", "sqlitetest-")
	if err != nil {
		return nil, fmt.Errorf("create template directory: %w", err)
	}
	defer os.RemoveAll(dir)

	path := filepath.Join(dir, "verve.db")

	db, err := sqlite.Open(ctx, path)
	if err != nil {
		return nil, err
	}

	if _, err := sqlite.Migrate(ctx, db, sqlite.MigrateOptions{}); err != nil {
		return nil, err
	}

	// Close checkpoints the write-ahead log, so that the file holds the whole database.
	if err := db.Close(ctx); err != nil {
		return nil, err
	}

	data, err := os.ReadFile(path) //nolint:gosec // G304: a file of the directory created above
	if err != nil {
		return nil, fmt.Errorf("read template: %w", err)
	}

	return data, nil
})

// Open opens a migrated database at path: a copy of a database that the test binary migrated
// once. The caller closes it.
func Open(t testing.TB, path string) *sqlite.DB {
	t.Helper()

	data, err := template()
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(path, data, dbFilePerm))

	db, err := sqlite.Open(t.Context(), path)
	require.NoError(t, err)

	return db
}
