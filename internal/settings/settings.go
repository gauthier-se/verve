// Package settings reads and changes the instance settings that admins manage (FR-14 of Accounts
// and administration). A setting has a default, an admin value, stored in instance_settings and
// applied without restart, or a value of the environment: an environment variable or the YAML file,
// which wins over the admin value, so that a declarative deployment stays the truth.
package settings

import (
	"context"
	"errors"
	"fmt"
	"maps"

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

// InvalidError is the error of a value that its setting refuses.
type InvalidError struct {
	// Code is the error of the setting, whose message is the code that the API answers with, such as
	// preferences.ErrLanguageUnsupported.
	Code error
}

func (e *InvalidError) Error() string { return e.Code.Error() }

func (e *InvalidError) Unwrap() error { return e.Code }

// entry is a setting of the registry.
type entry struct {
	key   string
	group string
	// doc describes the values that an admin can send, for the API documentation.
	doc string
	// fallback is the default value, empty for null.
	fallback string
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

// registry lists the settings by group, in the order of the instance settings page. A group of a
// later feature adds its entries here. Never modified.
var registry = []entry{
	{
		key: KeyPublicURL, group: GroupGeneral, configPath: "public_url",
		doc: "The public URL, which only VERVE_PUBLIC_URL or public_url in the YAML file sets: any value, null " +
			"included, answers 409 setting_locked.",
	},
	{
		key: KeyDefaultLanguage, group: GroupGeneral, fallback: "en", editable: true, validate: validLanguage,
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

	for _, e := range registry {
		if e.configPath == "" {
			continue
		}

		if override, ok := cfg.Override(e.configPath); ok {
			overrides[e.key] = override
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
	var stored map[string]string

	if repo != nil {
		var err error
		if stored, err = adminValues(ctx, repo); err != nil {
			return "", err
		}
	}

	return *s.resolve(registry[indexOf(KeyDefaultLanguage)], stored).Value, nil
}

// Update applies patch for the admin of adminID, in one transaction of st that records
// instance.settings_changed with the keys whose value changed, and the client of ctx, unless none
// did: storing the default as the admin value, or removing an admin value equal to the default,
// changes the origin only. It returns the settings as Groups does. A key that no setting has returns
// ErrUnknown, a setting that the environment sets ErrLocked, and a value that its setting refuses an
// InvalidError, the first in the order of the registry, and changes nothing.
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

		before := maps.Clone(stored)

		if err := apply(ctx, tx.InstanceSettings(), stored, patch); err != nil {
			return err
		}

		if changed := s.changedKeys(patch, before, stored); len(changed) > 0 {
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

	for _, e := range registry {
		value, ok := patch[e.key]
		if !ok {
			continue
		}

		if _, set := s.overrides[e.key]; set || !e.editable {
			return ErrLocked
		}

		if value != nil && e.validate != nil {
			if err := e.validate(*value); err != nil {
				return &InvalidError{Code: err}
			}
		}
	}

	return nil
}

// apply writes the admin values of patch through repo, and updates stored, the admin values that
// repo held, to match.
func apply(ctx context.Context, repo store.InstanceSettingsRepository, stored map[string]string, patch Patch) error {
	for _, e := range registry {
		value, ok := patch[e.key]
		if !ok {
			continue
		}

		current, has := stored[e.key]

		switch {
		case value == nil && has:
			if err := repo.Delete(ctx, e.key); err != nil {
				return fmt.Errorf("remove admin value of %s: %w", e.key, err)
			}

			delete(stored, e.key)
		case value != nil && (!has || current != *value):
			if err := repo.Set(ctx, e.key, *value); err != nil {
				return fmt.Errorf("store admin value of %s: %w", e.key, err)
			}

			stored[e.key] = *value
		}
	}

	return nil
}

// changedKeys returns the keys of patch, in the order of the registry, whose effective value differs
// between the admin values before and after.
func (s *Settings) changedKeys(patch Patch, before, after map[string]string) []string {
	var changed []string

	for _, e := range registry {
		if _, ok := patch[e.key]; !ok {
			continue
		}

		if !sameValue(s.resolve(e, before).Value, s.resolve(e, after).Value) {
			changed = append(changed, e.key)
		}
	}

	return changed
}

// sameValue reports whether a and b are both null or hold the same value.
func sameValue(a, b *string) bool {
	if a == nil || b == nil {
		return a == b
	}

	return *a == *b
}

// groupsOf returns the settings by group with the admin values stored.
func (s *Settings) groupsOf(stored map[string]string) []Group {
	var groups []Group

	for _, e := range registry {
		if len(groups) == 0 || groups[len(groups)-1].Key != e.group {
			groups = append(groups, Group{Key: e.group})
		}

		last := &groups[len(groups)-1]
		last.Settings = append(last.Settings, s.resolve(e, stored))
	}

	return groups
}

// resolve returns the effective value of e: the value of the environment, else the admin value
// stored, else the default.
func (s *Settings) resolve(e entry, stored map[string]string) Setting {
	if override, ok := s.overrides[e.key]; ok {
		return Setting{Key: e.key, Value: &override.Value, Origin: OriginEnvironment, Variable: override.Variable}
	}

	if value, ok := stored[e.key]; ok && e.editable {
		return Setting{Key: e.key, Value: &value, Origin: OriginAdmin}
	}

	setting := Setting{Key: e.key, Origin: OriginDefault}
	if e.fallback != "" {
		fallback := e.fallback
		setting.Value = &fallback
	}

	return setting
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
	for i, e := range registry {
		if e.key == key {
			return i
		}
	}

	return -1
}
