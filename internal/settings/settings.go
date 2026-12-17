// Package settings reads and changes the instance settings that admins manage (FR-14 of Accounts
// and administration). A setting has a default, an admin value, stored in instance_settings and
// applied without restart, or a value of the environment: an environment variable or the YAML file,
// which wins over the admin value, so that a declarative deployment stays the truth.
package settings

import (
	"context"
	"errors"
	"fmt"

	"github.com/gauthier-se/verve/internal/audit"
	"github.com/gauthier-se/verve/internal/config"
	"github.com/gauthier-se/verve/internal/preferences"
	"github.com/gauthier-se/verve/internal/store"
)

// Origin tells where the value of a setting comes from.
type Origin string

// The origins of a value.
const (
	OriginDefault     Origin = "default"
	OriginAdmin       Origin = "admin"
	OriginEnvironment Origin = "environment"
)

// The groups of the settings, as the instance settings page shows them.
const (
	GroupGeneral = "general"
)

// The keys of the settings.
const (
	KeyPublicURL       = "public_url"
	KeyDefaultLanguage = "default_language"
)

var (
	// ErrLocked is the error of a change of a setting that the environment sets, whose message is
	// the code that the API answers with.
	ErrLocked = errors.New("setting_locked")
	// ErrUnknown is the error of a change of a key that no setting has.
	ErrUnknown = errors.New("unknown setting")
)

// entry is a setting of the registry.
type entry struct {
	key   string
	group string
	// doc describes the values that an admin can send, for the API documentation.
	doc string
	// fallback is the default value, nil for null.
	fallback *string
	// configPath is the YAML path of the configuration that sets the setting, such as public_url, or
	// empty when only an admin sets it. The environment variable of that path names the origin.
	configPath string
	// editable tells that an admin can store a value: false for a setting that only the
	// environment sets.
	editable bool
	// validate returns the error of an admin value that the setting refuses, whose message is the
	// code that the API answers with, or nil. Nil accepts any value.
	validate func(value string) error
}

// en is the default language of an instance.
var en = "en"

// registry lists the settings by group, in the order of the instance settings page. A group of a
// later feature adds its entries here. Never modified.
var registry = []entry{
	{
		key: KeyPublicURL, group: GroupGeneral, configPath: "public_url",
		doc: "The public URL, which only VERVE_PUBLIC_URL or public_url in the YAML file sets: any value, null " +
			"included, answers 409 setting_locked.",
	},
	{
		key: KeyDefaultLanguage, group: GroupGeneral, fallback: &en, editable: true, validate: validLanguage,
		doc: "The default language of the instance, en or fr, or null for en. Any other answers 422 " +
			"language_unsupported.",
	},
}

// Definition describes a setting for the API.
type Definition struct {
	Key   string
	Group string
	// Doc describes the values that an admin can send.
	Doc string
}

// Definitions returns the settings of the registry, by group, in the order of the instance settings
// page.
func Definitions() []Definition {
	definitions := make([]Definition, 0, len(registry))
	for _, e := range registry {
		definitions = append(definitions, Definition{Key: e.key, Group: e.group, Doc: e.doc})
	}

	return definitions
}

// validLanguage refuses a language that Verve is not translated into, as the language preference
// does.
func validLanguage(value string) error {
	if !preferences.SupportsLanguage(value) {
		return preferences.ErrLanguageUnsupported
	}

	return nil
}

// Setting is a setting with its effective value.
type Setting struct {
	Key string
	// Value is nil for null.
	Value  *string
	Origin Origin
	// Variable is the environment variable that sets the value, for OriginEnvironment only.
	Variable string
}

// Group is a group of settings, in the order of the registry.
type Group struct {
	Key      string
	Settings []Setting
}

// Patch changes settings by key: a value replaces the admin value of its setting, and nil removes
// it, which gives the setting its default back. A key left out keeps its setting.
type Patch map[string]*string

// Settings reads and changes the instance settings, with the values that the configuration of the
// server sets.
type Settings struct {
	// overrides holds the values of the environment, by key.
	overrides map[string]config.Override
}

// New returns the settings of a server started with cfg, whose environment variables and YAML file
// set the settings of their paths.
func New(cfg config.Config) *Settings {
	overrides := make(map[string]config.Override)

	for _, d := range registry {
		if d.configPath == "" {
			continue
		}

		if override, ok := cfg.Override(d.configPath); ok {
			overrides[d.key] = override
		}
	}

	return &Settings{overrides: overrides}
}

// Groups returns every setting by group, with its effective value, read in repo.
func (s *Settings) Groups(ctx context.Context, repo store.InstanceSettingsRepository) ([]Group, error) {
	stored, err := adminValues(ctx, repo)
	if err != nil {
		return nil, err
	}

	return s.groupsOf(stored), nil
}

// DefaultLanguage returns the default language of the instance, read in repo: the admin value, or
// en. A nil repo holds no admin value, for a server without a store.
func (s *Settings) DefaultLanguage(ctx context.Context, repo store.InstanceSettingsRepository) (string, error) {
	stored := make(map[string]string, 1)

	if repo != nil {
		setting, err := repo.Get(ctx, KeyDefaultLanguage)

		switch {
		case errors.Is(err, store.ErrNotFound):
		case err != nil:
			return "", fmt.Errorf("read default language: %w", err)
		default:
			stored[setting.Key] = setting.Value
		}
	}

	return *s.resolve(registry[indexOf(KeyDefaultLanguage)], stored).Value, nil
}

// Update applies patch for the admin of adminID, in one transaction of st that records
// instance.settings_changed with the keys whose admin value changed, and the client of ctx, unless
// none did. It returns the settings as Groups does. A key that no setting has returns ErrUnknown, a
// setting that the environment sets ErrLocked, and a value that its setting refuses the error of the
// setting, the first in the order of the registry, and changes nothing.
func (s *Settings) Update(ctx context.Context, st store.Store, adminID int64, patch Patch) ([]Group, error) {
	if err := s.check(patch); err != nil {
		return nil, err
	}

	var groups []Group

	err := st.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		stored, err := adminValues(ctx, tx.InstanceSettings())
		if err != nil {
			return err
		}

		changed, err := apply(ctx, tx.InstanceSettings(), stored, patch)
		if err != nil {
			return err
		}

		if len(changed) > 0 {
			if err := audit.Record(ctx, tx.AuditEvents(), audit.InstanceSettingsChanged(adminID, changed)); err != nil {
				return fmt.Errorf("record settings change: %w", err)
			}
		}

		groups = s.groupsOf(stored)

		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("update instance settings: %w", err)
	}

	return groups, nil
}

// check returns the error of the first setting of patch, in the order of the registry, that refuses
// its change, or nil.
func (s *Settings) check(patch Patch) error {
	for key := range patch {
		if indexOf(key) < 0 {
			return fmt.Errorf("%w: %q", ErrUnknown, key)
		}
	}

	for _, d := range registry {
		value, ok := patch[d.key]
		if !ok {
			continue
		}

		if _, set := s.overrides[d.key]; set || !d.editable {
			return ErrLocked
		}

		if value != nil && d.validate != nil {
			if err := d.validate(*value); err != nil {
				return err
			}
		}
	}

	return nil
}

// apply writes the admin values of patch through repo, updates stored, the admin values that repo
// held, and returns the keys whose admin value changed, in the order of the registry.
func apply(ctx context.Context, repo store.InstanceSettingsRepository, stored map[string]string, patch Patch) ([]string, error) {
	var changed []string

	for _, d := range registry {
		value, ok := patch[d.key]
		if !ok {
			continue
		}

		current, has := stored[d.key]

		switch {
		case value == nil && has:
			if err := repo.Delete(ctx, d.key); err != nil {
				return nil, err
			}

			delete(stored, d.key)
		case value != nil && (!has || current != *value):
			if err := repo.Set(ctx, d.key, *value); err != nil {
				return nil, err
			}

			stored[d.key] = *value
		default:
			continue
		}

		changed = append(changed, d.key)
	}

	return changed, nil
}

// groupsOf returns the settings by group with the admin values stored.
func (s *Settings) groupsOf(stored map[string]string) []Group {
	var groups []Group

	for _, d := range registry {
		if len(groups) == 0 || groups[len(groups)-1].Key != d.group {
			groups = append(groups, Group{Key: d.group})
		}

		last := &groups[len(groups)-1]
		last.Settings = append(last.Settings, s.resolve(d, stored))
	}

	return groups
}

// resolve returns the effective value of d: the value of the environment, else the admin value
// stored, else the default.
func (s *Settings) resolve(d entry, stored map[string]string) Setting {
	if override, ok := s.overrides[d.key]; ok {
		return Setting{Key: d.key, Value: &override.Value, Origin: OriginEnvironment, Variable: override.Variable}
	}

	if value, ok := stored[d.key]; ok && d.editable {
		return Setting{Key: d.key, Value: &value, Origin: OriginAdmin}
	}

	value := Setting{Key: d.key, Origin: OriginDefault}
	if d.fallback != nil {
		fallback := *d.fallback
		value.Value = &fallback
	}

	return value
}

// adminValues returns the admin values that repo stores for the settings of the registry, by key.
func adminValues(ctx context.Context, repo store.InstanceSettingsRepository) (map[string]string, error) {
	rows, err := repo.List(ctx)
	if err != nil {
		return nil, fmt.Errorf("read instance settings: %w", err)
	}

	stored := make(map[string]string, len(registry))

	for _, row := range rows {
		if indexOf(row.Key) >= 0 {
			stored[row.Key] = row.Value
		}
	}

	return stored, nil
}

// indexOf returns the index of the setting of key in the registry, or -1.
func indexOf(key string) int {
	for i, d := range registry {
		if d.key == key {
			return i
		}
	}

	return -1
}
