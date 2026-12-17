package settings_test

import (
	"context"
	"errors"
	"net/netip"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/audit"
	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/config"
	"github.com/gauthier-se/verve/internal/preferences"
	"github.com/gauthier-se/verve/internal/settings"
	"github.com/gauthier-se/verve/internal/store"
	"github.com/gauthier-se/verve/internal/store/sqlite"
	"github.com/gauthier-se/verve/internal/store/sqlite/sqlitetest"
)

// settingsEnv holds a store on a migrated database and an admin of it.
type settingsEnv struct {
	store store.Store
	admin store.User
}

// newSettingsEnv returns a settingsEnv on a fresh temporary directory. The store is closed at the
// end of the test.
func newSettingsEnv(t *testing.T) settingsEnv {
	t.Helper()

	db := sqlitetest.Open(t, filepath.Join(t.TempDir(), "verve.db"))

	s := sqlite.New(db, clock.NewFake(time.Date(2026, 12, 17, 9, 0, 0, 0, time.UTC)))
	t.Cleanup(func() { require.NoError(t, s.Close(context.Background())) })

	admin, err := s.Users().Create(t.Context(), store.NewUser{Username: "root", Role: store.RoleAdmin})
	require.NoError(t, err)

	return settingsEnv{store: s, admin: admin}
}

// loadConfig returns the configuration of the environment environ and of a YAML file holding yaml,
// none when yaml is empty.
func loadConfig(t *testing.T, environ map[string]string, yaml string) config.Config {
	t.Helper()

	opts := config.LoadOptions{Env: environ}

	if yaml != "" {
		opts.File = filepath.Join(t.TempDir(), "verve.yaml")
		require.NoError(t, os.WriteFile(opts.File, []byte(yaml), 0o600))
	}

	cfg, err := config.Load(opts)
	require.NoError(t, err)

	return cfg
}

// general returns the groups of an instance whose general group holds publicURL and language.
func general(publicURL, language settings.Setting) []settings.Group {
	return []settings.Group{{Key: settings.GroupGeneral, Settings: []settings.Setting{publicURL, language}}}
}

// ptr returns a pointer to s.
func ptr(s string) *string {
	return &s
}

// The values of the settings of the general group that the tests expect.
var (
	publicURLUnset = settings.Setting{Key: settings.KeyPublicURL, Origin: settings.OriginDefault}
	languageEN     = settings.Setting{Key: settings.KeyDefaultLanguage, Value: ptr("en"), Origin: settings.OriginDefault}
	languageFR     = settings.Setting{Key: settings.KeyDefaultLanguage, Value: ptr("fr"), Origin: settings.OriginAdmin}
)

// groups reads the groups of s on env.
func (env settingsEnv) groups(t *testing.T, s *settings.Settings) []settings.Group {
	t.Helper()

	groups, err := s.Groups(t.Context(), env.store.InstanceSettings())
	require.NoError(t, err)

	return groups
}

// events returns the instance.settings_changed events of env, newest first.
func (env settingsEnv) events(t *testing.T) []store.AuditEvent {
	t.Helper()

	events, err := env.store.AuditEvents().List(t.Context(),
		store.AuditEventsFilter{Type: audit.TypeInstanceSettingsChanged}, store.PageRequest{Limit: 100})
	require.NoError(t, err)

	return events
}

// Given the environment, the YAML file and the admin values, then each setting of the general group
// has its value and its origin: public_url from VERVE_PUBLIC_URL or public_url in the YAML file,
// named by its variable in both cases, else null with the origin default, and default_language from
// the admin value, else en with the origin default.
func TestGroups_ResolvesEachSettingFromTheDefaultTheAdminValueAndTheEnvironment(t *testing.T) {
	t.Parallel()

	fromEnvironment := settings.Setting{
		Key: settings.KeyPublicURL, Value: ptr("https://verve.example.com"),
		Origin: settings.OriginEnvironment, Variable: "VERVE_PUBLIC_URL",
	}

	tests := []struct {
		name     string
		environ  map[string]string
		yaml     string
		language string
		want     []settings.Group
	}{
		{name: "Defaults", want: general(publicURLUnset, languageEN)},
		{
			name:    "PublicURLFromTheEnvironment",
			environ: map[string]string{"VERVE_PUBLIC_URL": "https://verve.example.com/"},
			want:    general(fromEnvironment, languageEN),
		},
		{
			name: "PublicURLFromTheYAMLFile",
			yaml: "public_url: https://verve.example.com\n",
			want: general(fromEnvironment, languageEN),
		},
		{name: "AdminLanguage", language: "fr", want: general(publicURLUnset, languageFR)},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			env := newSettingsEnv(t)
			if tt.language != "" {
				require.NoError(t, env.store.InstanceSettings().Set(t.Context(), settings.KeyDefaultLanguage, tt.language))
			}

			require.Equal(t, tt.want, env.groups(t, settings.New(loadConfig(t, tt.environ, tt.yaml))))
		})
	}
}

// Given an admin who sets the default language to fr, then it is fr with the origin admin, stored
// so that a server started again reads it, and DefaultLanguage answers it at once. null then removes
// the admin value, which gives en with the origin default back.
func TestUpdate_SetsAndRemovesTheAdminValue(t *testing.T) {
	t.Parallel()

	env := newSettingsEnv(t)
	cfg := loadConfig(t, nil, "")
	s := settings.New(cfg)

	groups, err := s.Update(t.Context(), env.store, env.admin.ID, settings.Patch{settings.KeyDefaultLanguage: ptr("fr")})
	require.NoError(t, err)
	require.Equal(t, general(publicURLUnset, languageFR), groups)
	require.Equal(t, general(publicURLUnset, languageFR), env.groups(t, settings.New(cfg)))

	language, err := s.DefaultLanguage(t.Context(), env.store.InstanceSettings())
	require.NoError(t, err)
	require.Equal(t, "fr", language)

	groups, err = s.Update(t.Context(), env.store, env.admin.ID, settings.Patch{settings.KeyDefaultLanguage: nil})
	require.NoError(t, err)
	require.Equal(t, general(publicURLUnset, languageEN), groups)

	language, err = s.DefaultLanguage(t.Context(), env.store.InstanceSettings())
	require.NoError(t, err)
	require.Equal(t, "en", language)
}

// Given an empty patch, then Update answers the settings and changes nothing.
func TestUpdate_EmptyPatchAnswersTheSettings(t *testing.T) {
	t.Parallel()

	env := newSettingsEnv(t)

	groups, err := settings.New(loadConfig(t, nil, "")).Update(t.Context(), env.store, env.admin.ID, settings.Patch{})
	require.NoError(t, err)
	require.Equal(t, general(publicURLUnset, languageEN), groups)
	require.Empty(t, env.events(t))
}

// Given a patch with a refused setting, then Update answers its error and changes nothing, even
// with a valid setting beside it: a language other than en or fr is language_unsupported, and
// public_url, which only the environment sets, is always setting_locked, null included.
func TestUpdate_RefusesAndChangesNothing(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		environ map[string]string
		patch   settings.Patch
		want    error
	}{
		{name: "UnsupportedLanguage", patch: settings.Patch{settings.KeyDefaultLanguage: ptr("de")}, want: preferences.ErrLanguageUnsupported},
		{name: "EmptyLanguage", patch: settings.Patch{settings.KeyDefaultLanguage: ptr("")}, want: preferences.ErrLanguageUnsupported},
		{name: "RegionalLanguage", patch: settings.Patch{settings.KeyDefaultLanguage: ptr("fr-FR")}, want: preferences.ErrLanguageUnsupported},
		{name: "UppercaseLanguage", patch: settings.Patch{settings.KeyDefaultLanguage: ptr("FR")}, want: preferences.ErrLanguageUnsupported},
		{name: "PublicURLUnset", patch: settings.Patch{settings.KeyPublicURL: ptr("https://verve.example.com")}, want: settings.ErrLocked},
		{name: "PublicURLNull", patch: settings.Patch{settings.KeyPublicURL: nil}, want: settings.ErrLocked},
		{
			name:    "PublicURLFromTheEnvironment",
			environ: map[string]string{"VERVE_PUBLIC_URL": "https://verve.example.com"},
			patch:   settings.Patch{settings.KeyPublicURL: ptr("https://other.example.com")},
			want:    settings.ErrLocked,
		},
		{
			name:  "ValidLanguageBesideALockedSetting",
			patch: settings.Patch{settings.KeyDefaultLanguage: ptr("fr"), settings.KeyPublicURL: ptr("https://verve.example.com")},
			want:  settings.ErrLocked,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			env := newSettingsEnv(t)
			cfg := loadConfig(t, tt.environ, "")
			before := env.groups(t, settings.New(cfg))

			_, err := settings.New(cfg).Update(t.Context(), env.store, env.admin.ID, tt.patch)
			require.ErrorIs(t, err, tt.want)

			require.Equal(t, before, env.groups(t, settings.New(cfg)))
			require.Empty(t, env.events(t))
		})
	}
}

// Given a patch with a key that no setting has, then Update fails and changes nothing.
func TestUpdate_RefusesAnUnknownKey(t *testing.T) {
	t.Parallel()

	env := newSettingsEnv(t)
	s := settings.New(loadConfig(t, nil, ""))

	_, err := s.Update(t.Context(), env.store, env.admin.ID,
		settings.Patch{settings.KeyDefaultLanguage: ptr("fr"), "unknown": ptr("x")})
	require.ErrorIs(t, err, settings.ErrUnknown)
	require.Equal(t, general(publicURLUnset, languageEN), env.groups(t, s))
}

// Given a change, then instance.settings_changed is recorded with the admin as actor, no subject,
// the client of the request and the keys whose value changed, never the values. A patch that changes
// no value records nothing: the value it already has, or null without an admin value.
func TestUpdate_RecordsTheChangedKeys(t *testing.T) {
	t.Parallel()

	env := newSettingsEnv(t)
	s := settings.New(loadConfig(t, nil, ""))
	ctx := audit.WithMeta(t.Context(), audit.Meta{IP: netip.MustParseAddr("192.0.2.7"), UserAgent: "Firefox"})

	_, err := s.Update(ctx, env.store, env.admin.ID, settings.Patch{settings.KeyDefaultLanguage: nil})
	require.NoError(t, err)
	require.Empty(t, env.events(t))

	_, err = s.Update(ctx, env.store, env.admin.ID, settings.Patch{settings.KeyDefaultLanguage: ptr("fr")})
	require.NoError(t, err)

	events := env.events(t)
	require.Len(t, events, 1)
	require.Equal(t, env.admin.ID, events[0].ActorID)
	require.Zero(t, events[0].SubjectID)
	require.Equal(t, "192.0.2.7", events[0].ClientIP)
	require.Equal(t, "Firefox", events[0].UserAgent)
	require.JSONEq(t, `{"keys":["default_language"]}`, string(events[0].Payload))

	_, err = s.Update(ctx, env.store, env.admin.ID, settings.Patch{settings.KeyDefaultLanguage: ptr("fr")})
	require.NoError(t, err)
	require.Len(t, env.events(t), 1)

	_, err = s.Update(ctx, env.store, env.admin.ID, settings.Patch{settings.KeyDefaultLanguage: nil})
	require.NoError(t, err)

	events = env.events(t)
	require.Len(t, events, 2)
	require.JSONEq(t, `{"keys":["default_language"]}`, string(events[0].Payload))
}

// Given no admin value, when an admin stores the default value, then it is stored with the origin
// admin, but its value stays the same and nothing is recorded. Removing it records nothing either.
func TestUpdate_RecordsNothingWhenOnlyTheOriginChanges(t *testing.T) {
	t.Parallel()

	env := newSettingsEnv(t)
	s := settings.New(loadConfig(t, nil, ""))
	pinned := settings.Setting{Key: settings.KeyDefaultLanguage, Value: ptr("en"), Origin: settings.OriginAdmin}

	groups, err := s.Update(t.Context(), env.store, env.admin.ID, settings.Patch{settings.KeyDefaultLanguage: ptr("en")})
	require.NoError(t, err)
	require.Equal(t, general(publicURLUnset, pinned), groups)
	require.Empty(t, env.events(t))

	groups, err = s.Update(t.Context(), env.store, env.admin.ID, settings.Patch{settings.KeyDefaultLanguage: nil})
	require.NoError(t, err)
	require.Equal(t, general(publicURLUnset, languageEN), groups)
	require.Empty(t, env.events(t))
}

// errAuditRefused is the error of the audit log of auditFailingStore.
var errAuditRefused = errors.New("audit log refused")

// auditFailingStore is a store whose transactions cannot append to the audit log.
type auditFailingStore struct {
	store.Store
}

func (s auditFailingStore) WithTx(ctx context.Context, fn func(ctx context.Context, tx store.Repositories) error) error {
	return s.Store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		return fn(ctx, auditFailingRepos{Repositories: tx})
	})
}

type auditFailingRepos struct {
	store.Repositories
}

func (r auditFailingRepos) AuditEvents() store.AuditEventsRepository {
	return auditFailingEvents{AuditEventsRepository: r.Repositories.AuditEvents()}
}

type auditFailingEvents struct {
	store.AuditEventsRepository
}

func (auditFailingEvents) Append(context.Context, store.NewAuditEvent) (store.AuditEvent, error) {
	return store.AuditEvent{}, errAuditRefused
}

// Given a change whose instance.settings_changed cannot be recorded, then Update fails and the admin
// value is not stored: the value and its event are written in one transaction.
func TestUpdate_RecordsItsEventInTheTransactionOfTheChange(t *testing.T) {
	t.Parallel()

	env := newSettingsEnv(t)
	s := settings.New(loadConfig(t, nil, ""))

	_, err := s.Update(t.Context(), auditFailingStore{Store: env.store}, env.admin.ID,
		settings.Patch{settings.KeyDefaultLanguage: ptr("fr")})
	require.ErrorIs(t, err, errAuditRefused)
	require.Equal(t, general(publicURLUnset, languageEN), env.groups(t, s))
}
