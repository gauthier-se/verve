// Package sqlitetest gives tests a migrated SQLite database without applying every migration in
// every test: the race detector makes the migrations the largest part of most database tests.
package sqlitetest

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/store/sqlite"
)

// dbFilePerm is the permission of the database file, that of the files sqlite.Open creates.
const dbFilePerm = 0o600

// migratedTemplate returns the content of a database file on which every migration is applied,
// built once per test binary. A write-once cache, so that each test binary migrates once.
var migratedTemplate = sync.OnceValues(func() ([]byte, error) {
	// Not the context of a test: a test that ends first must not leave a failed template behind.
	ctx := context.Background()

	dir, err := os.MkdirTemp("", "verve-migrated-template-")
	if err != nil {
		return nil, fmt.Errorf("create template directory: %w", err)
	}
	// The template is in memory once read: a directory left behind only costs a temporary file.
	defer func() { _ = os.RemoveAll(dir) }()

	path := filepath.Join(dir, "verve.db")

	db, err := sqlite.Open(ctx, path)
	if err != nil {
		return nil, fmt.Errorf("open template: %w", err)
	}

	_, migrateErr := sqlite.Migrate(ctx, db, sqlite.MigrateOptions{})

	// Close checkpoints the write-ahead log, so that the file holds the whole database.
	if err := errors.Join(migrateErr, db.Close(ctx)); err != nil {
		return nil, fmt.Errorf("migrate template: %w", err)
	}

	data, err := os.ReadFile(path) //nolint:gosec // G304: a file of the directory created above
	if err != nil {
		return nil, fmt.Errorf("read template: %w", err)
	}

	return data, nil
})

// Open opens a migrated database at path. A new path gets a copy of migratedTemplate. An existing
// database, such as one that a test opens again to restart on it, keeps its rows and is migrated in
// place. The caller closes it.
func Open(t testing.TB, path string) *sqlite.DB {
	t.Helper()

	_, err := os.Stat(path)

	existing := !errors.Is(err, fs.ErrNotExist)
	if existing {
		require.NoError(t, err)
	} else {
		data, err := migratedTemplate()
		require.NoError(t, err)
		require.NoError(t, os.WriteFile(path, data, dbFilePerm))
	}

	db, err := sqlite.Open(t.Context(), path)
	require.NoError(t, err)

	if existing {
		_, err = sqlite.Migrate(t.Context(), db, sqlite.MigrateOptions{})
		require.NoError(t, err)
	}

	return db
}
