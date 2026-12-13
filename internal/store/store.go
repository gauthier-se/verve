// Package store declares the storage interfaces that domain code depends on. Implementations live
// in sub-packages (internal/store/sqlite) and pass the contract suites of internal/store/storetest.
package store

import (
	"context"
	"errors"
	"time"
)

var (
	// ErrNotFound is returned when the requested record does not exist.
	ErrNotFound = errors.New("store: not found")
	// ErrConflict is returned when a write conflicts with an existing record.
	ErrConflict = errors.New("store: conflict")
	// ErrInvalid is returned when a write or a request holds a value that the store refuses.
	ErrInvalid = errors.New("store: invalid")
	// ErrFull is returned when a write fails because the storage is full, so that a caller can ask
	// its client to retry later.
	ErrFull = errors.New("store: storage full")
)

// Repositories gives access to every repository. Used outside WithTx, each write is committed on
// its own when it returns.
type Repositories interface {
	InstanceSettings() InstanceSettingsRepository
	Jobs() JobsRepository
	AuditEvents() AuditEventsRepository
	Users() UsersRepository
	Sessions() SessionsRepository
	Preferences() PreferencesRepository
	Profiles() ProfileRepository
	Invitations() InvitationsRepository
	APITokens() APITokensRepository
	MetricTypes() MetricTypesRepository
	Sources() SourcesRepository
	SourcePriorities() SourcePrioritiesRepository
	Samples() SamplesRepository
	Workouts() WorkoutsRepository
	Imports() ImportsRepository
	Uploads() UploadsRepository
	Aggregates() AggregatesRepository
	BlockRules() BlockRulesRepository
	HAEAutomations() HAEAutomationsRepository

	// AfterCommit calls fn once the writes made through these repositories are committed: at once
	// outside WithTx, where each write is committed when it returns, and after the commit inside
	// WithTx, in the order of the calls. fn does not run when the transaction rolls back.
	AfterCommit(fn func())
}

// Store is the storage of Verve.
type Store interface {
	Repositories

	// WithTx runs fn in a single transaction, through the repositories passed as tx. The writes of
	// fn are committed when it returns nil. When fn returns an error, they are rolled back and that
	// error is returned. When fn panics, they are rolled back and the panic propagates.
	//
	// fn must use tx only: implementations may have a single writer, which fn holds, so a write
	// through the Store inside fn can wait forever.
	WithTx(ctx context.Context, fn func(ctx context.Context, tx Repositories) error) error

	// Snapshot writes a consistent copy of the whole storage to a new file at path, which must not
	// exist. It holds no writer: writes go on meanwhile, and the copy holds the writes committed when
	// it starts. Its permissions are those of a new file of the process.
	Snapshot(ctx context.Context, path string) error

	// Close releases the storage.
	Close(ctx context.Context) error
}

// Cursor is the position of an item in a list sorted by time then id, newest first unless the list
// says otherwise. The zero Cursor is the start of the list.
type Cursor struct {
	At time.Time
	ID int64
}

// PageRequest asks a list sorted newest first, by time then id, for the items after a position.
type PageRequest struct {
	// After is the position of the last item of the previous page, or zero for the first page.
	After Cursor
	// Limit is the maximum number of items, at least 1.
	Limit int
}

// Setting is an admin-managed instance setting.
type Setting struct {
	Key   string
	Value string
	// UpdatedAt is the time of the last Set, in UTC with millisecond precision.
	UpdatedAt time.Time
}

// InstanceSettingsRepository stores the admin-managed instance settings.
type InstanceSettingsRepository interface {
	// Get returns the setting of key, or ErrNotFound.
	Get(ctx context.Context, key string) (Setting, error)
	// List returns every setting, sorted by key.
	List(ctx context.Context) ([]Setting, error)
	// Set creates or replaces the setting of key, with the current time as UpdatedAt.
	Set(ctx context.Context, key, value string) error
	// Delete removes the setting of key, or returns ErrNotFound.
	Delete(ctx context.Context, key string) error
}
