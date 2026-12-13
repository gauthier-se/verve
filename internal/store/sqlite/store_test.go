package sqlite

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
	"github.com/gauthier-se/verve/internal/store/storetest"
)

// newTestStore returns a store on a migrated database in a fresh temporary directory, and the
// database for checks on its pools. The store is closed at the end of the test.
func newTestStore(t *testing.T, clk clock.Clock) (store.Store, *DB) {
	t.Helper()

	return openTestStore(t, filepath.Join(t.TempDir(), "verve.db"), clk)
}

// migratedTemplate returns the content of a database file on which every migration is applied,
// built once per test binary. internal/store/sqlite/sqlitetest has the same, for the other
// packages: it imports this one, so these tests cannot use it. Keep both in step.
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

	db, err := Open(ctx, path)
	if err != nil {
		return nil, fmt.Errorf("open template: %w", err)
	}

	_, migrateErr := Migrate(ctx, db, MigrateOptions{})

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

// openTestStore returns a store on the migrated database at path, and the database. A new path gets
// a copy of migratedTemplate, and an existing database is migrated in place. The store is closed at
// the end of the test.
func openTestStore(t *testing.T, path string, clk clock.Clock) (store.Store, *DB) {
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

	db, err := Open(t.Context(), path)
	require.NoError(t, err)

	if existing {
		_, err = Migrate(t.Context(), db, MigrateOptions{})
		require.NoError(t, err)
	}

	s := New(db, clk)
	t.Cleanup(func() { require.NoError(t, s.Close(context.Background())) })

	return s, db
}

// Given the contract suite storetest.RunInstanceSettings, then the SQLite implementation passes it.
func TestStore_InstanceSettingsContract(t *testing.T) {
	t.Parallel()

	storetest.RunInstanceSettings(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunJobs, then the SQLite implementation passes it.
func TestStore_JobsContract(t *testing.T) {
	t.Parallel()

	storetest.RunJobs(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunAuditEvents, then the SQLite implementation passes it.
func TestStore_AuditEventsContract(t *testing.T) {
	t.Parallel()

	storetest.RunAuditEvents(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunUsers, then the SQLite implementation passes it.
func TestStore_UsersContract(t *testing.T) {
	t.Parallel()

	storetest.RunUsers(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunSessions, then the SQLite implementation passes it.
func TestStore_SessionsContract(t *testing.T) {
	t.Parallel()

	storetest.RunSessions(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunPreferences, then the SQLite implementation passes it.
func TestStore_PreferencesContract(t *testing.T) {
	t.Parallel()

	storetest.RunPreferences(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunProfiles, then the SQLite implementation passes it.
func TestStore_ProfilesContract(t *testing.T) {
	t.Parallel()

	storetest.RunProfiles(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunInvitations, then the SQLite implementation passes it.
func TestStore_InvitationsContract(t *testing.T) {
	t.Parallel()

	storetest.RunInvitations(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunTokens, then the SQLite implementation passes it.
func TestStore_TokensContract(t *testing.T) {
	t.Parallel()

	storetest.RunTokens(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunPasswordResetLinks, then the SQLite implementation passes
// it.
func TestStore_PasswordResetLinksContract(t *testing.T) {
	t.Parallel()

	storetest.RunPasswordResetLinks(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given two stores on one file, when both write concurrently in short transactions, then every
// write lands and no SQLITE_BUSY error surfaces.
func TestStore_ConcurrentWritesOnTwoStoresAllLand(t *testing.T) {
	t.Parallel()

	const (
		writersPerStore = 4
		writesPerWriter = 25
	)

	ctx := t.Context()
	clk := clock.NewFake(txTestNow)
	path := filepath.Join(t.TempDir(), "verve.db")

	first, _ := openTestStore(t, path, clk)
	second, _ := openTestStore(t, path, clk)
	stores := []store.Store{first, second}

	var wg sync.WaitGroup

	errs := make(chan error, len(stores)*writersPerStore*writesPerWriter)

	for i, s := range stores {
		for writer := range writersPerStore {
			wg.Go(func() {
				for write := range writesPerWriter {
					key := fmt.Sprintf("store-%d-writer-%d-write-%d", i, writer, write)
					if err := s.InstanceSettings().Set(ctx, key, "value"); err != nil {
						errs <- err
					}
				}
			})
		}
	}

	wg.Wait()
	close(errs)

	for err := range errs {
		require.NoError(t, err)
	}

	for _, s := range stores {
		settings, err := s.InstanceSettings().List(ctx)
		require.NoError(t, err)
		require.Len(t, settings, len(stores)*writersPerStore*writesPerWriter)
	}
}

// Given two stores on one file claiming N jobs concurrently, then each job is claimed exactly once.
func TestJobs_ConcurrentClaimsOnTwoStoresClaimEachJobOnce(t *testing.T) {
	t.Parallel()

	const (
		jobCount         = 60
		claimersPerStore = 2
	)

	ctx := t.Context()
	clk := clock.NewFake(txTestNow)
	path := filepath.Join(t.TempDir(), "verve.db")

	first, _ := openTestStore(t, path, clk)
	second, _ := openTestStore(t, path, clk)
	stores := []store.Store{first, second}

	for range jobCount {
		_, err := stores[0].Jobs().Enqueue(ctx, store.NewJob{
			Kind:    "test.job",
			Payload: json.RawMessage(`{}`),
			RunAt:   txTestNow,
		})
		require.NoError(t, err)
	}

	var (
		wg      sync.WaitGroup
		mu      sync.Mutex
		claimed = make(map[int64]int, jobCount)
	)

	errs := make(chan error, len(stores)*claimersPerStore)

	for _, s := range stores {
		for range claimersPerStore {
			wg.Go(func() {
				for {
					job, _, err := s.Jobs().Claim(ctx, time.Minute)
					if errors.Is(err, store.ErrNotFound) {
						return
					}

					if err != nil {
						errs <- err

						return
					}

					mu.Lock()
					claimed[job.ID]++
					mu.Unlock()
				}
			})
		}
	}

	wg.Wait()
	close(errs)

	for err := range errs {
		require.NoError(t, err)
	}

	require.Len(t, claimed, jobCount)

	for id, claims := range claimed {
		require.Equal(t, 1, claims, "job %d", id)
	}
}

// Given the contract suite storetest.RunSources, then the SQLite implementation passes it.
func TestStore_SourcesContract(t *testing.T) {
	t.Parallel()

	storetest.RunSources(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunSourcePriorities, then the SQLite implementation passes it.
func TestStore_SourcePrioritiesContract(t *testing.T) {
	t.Parallel()

	storetest.RunSourcePriorities(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunMetricTypes, then the SQLite implementation passes it.
func TestStore_MetricTypesContract(t *testing.T) {
	t.Parallel()

	storetest.RunMetricTypes(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunSamples, then the SQLite implementation passes it.
func TestStore_SamplesContract(t *testing.T) {
	t.Parallel()

	storetest.RunSamples(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunWorkouts, then the SQLite implementation passes it.
func TestStore_WorkoutsContract(t *testing.T) {
	t.Parallel()

	storetest.RunWorkouts(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunWorkoutRoutes, then the SQLite implementation passes it.
func TestStore_WorkoutRoutesContract(t *testing.T) {
	t.Parallel()

	storetest.RunWorkoutRoutes(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunImports, then the SQLite implementation passes it.
func TestStore_ImportsContract(t *testing.T) {
	t.Parallel()

	storetest.RunImports(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunUploads, then the SQLite implementation passes it.
func TestStore_UploadsContract(t *testing.T) {
	t.Parallel()

	storetest.RunUploads(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunAggregates, then the SQLite implementation passes it.
func TestStore_AggregatesContract(t *testing.T) {
	t.Parallel()

	storetest.RunAggregates(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunBlockRules, then the SQLite implementation passes it.
func TestStore_BlockRulesContract(t *testing.T) {
	t.Parallel()

	storetest.RunBlockRules(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}

// Given the contract suite storetest.RunHAEAutomations, then the SQLite implementation passes it.
func TestStore_HAEAutomationsContract(t *testing.T) {
	t.Parallel()

	storetest.RunHAEAutomations(t, func(t *testing.T, clk clock.Clock) store.Store {
		t.Helper()

		s, _ := newTestStore(t, clk)

		return s
	})
}
