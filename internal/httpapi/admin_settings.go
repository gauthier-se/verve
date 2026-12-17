package httpapi

import (
	"context"
	"errors"
	"fmt"
	"net/http"

	"github.com/danielgtaylor/huma/v2"

	"github.com/gauthier-se/verve/internal/preferences"
	"github.com/gauthier-se/verve/internal/settings"
)

// InstanceSettings are the instance settings by group, in the order of the instance settings page.
type InstanceSettings struct {
	Groups []InstanceSettingsGroup `json:"groups" nullable:"false" doc:"The groups of settings, in the order of the page."`
}

// InstanceSettingsGroup is a group of instance settings.
type InstanceSettingsGroup struct {
	Key      string            `json:"key" example:"general" doc:"The key of the group, which the web app translates. A newer server can send groups that an older client does not know."`
	Settings []InstanceSetting `json:"settings" nullable:"false" doc:"The settings of the group, in the order of the page."`
}

// InstanceSetting is an instance setting with its effective value and where it comes from.
type InstanceSetting struct {
	Key      string  `json:"key" example:"default_language" doc:"The key of the setting."`
	Value    *string `json:"value" nullable:"true" example:"en" doc:"The effective value, or null when the setting has none."`
	Origin   string  `json:"origin" enum:"default,admin,environment" doc:"default for the default value, admin for a value that an admin stored, environment for a value of an environment variable or the YAML file, which an admin cannot change."`
	Variable string  `json:"variable,omitempty" example:"VERVE_PUBLIC_URL" doc:"The environment variable that sets the value, for the origin environment only."`
}

// instanceSettingsOutput is the response of the instance settings operations.
type instanceSettingsOutput struct {
	Body InstanceSettings
}

// SettingsPatch holds the instance settings that a PATCH changes, by key: a string stores it as
// the admin value, null removes the admin value, and a setting left out keeps its value. Its schema
// lists the settings of the registry, so that a setting added there is described here.
type SettingsPatch map[string]*string

// Schema describes each setting of the registry as an optional string that takes null, and refuses
// any other key.
func (SettingsPatch) Schema(huma.Registry) *huma.Schema {
	s := &huma.Schema{
		Type:                 huma.TypeObject,
		Properties:           map[string]*huma.Schema{},
		AdditionalProperties: false,
		Description:          "The settings to change, by key. Each setting left out keeps its value.",
	}

	for _, d := range settings.Definitions() {
		s.Properties[d.Key] = &huma.Schema{Type: huma.TypeString, Nullable: true, Description: d.Doc}
	}

	return s
}

// updateInstanceSettingsInput is the input of PATCH /api/v1/admin/settings.
type updateInstanceSettingsInput struct {
	Body SettingsPatch
}

// registerAdminSettings registers GET and PATCH /api/v1/admin/settings, which read and change the
// instance settings in deps.Store with deps.Settings.
func registerAdminSettings(api huma.API, deps APIDeps) {
	huma.Register(api, huma.Operation{
		OperationID: "get-admin-settings",
		Method:      http.MethodGet,
		Path:        "/api/v1/admin/settings",
		Summary:     "Get the instance settings",
		Description: "Returns the instance settings by group, each with its effective value and its origin: " +
			"default, admin or environment, which names its environment variable.",
		Tags:     []string{"Admin"},
		Security: sessionSecurity(),
		Errors:   []int{http.StatusUnauthorized, http.StatusForbidden},
	}, func(ctx context.Context, _ *struct{}) (*instanceSettingsOutput, error) {
		if _, err := requireAdmin(ctx); err != nil {
			return nil, err
		}

		groups, err := deps.Settings.Groups(ctx, deps.Store.InstanceSettings())
		if err != nil {
			return nil, fmt.Errorf("get instance settings: %w", err)
		}

		return &instanceSettingsOutput{Body: instanceSettingsOf(groups)}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "update-admin-settings",
		Method:      http.MethodPatch,
		Path:        "/api/v1/admin/settings",
		Summary:     "Change the instance settings",
		Description: "Changes the settings given in the body, keeps the ones left out, removes the admin value " +
			"of the ones given as null, which go back to their default, and returns the settings as GET does. " +
			"The changes apply without restart. A setting that the environment sets answers 409 " +
			"`setting_locked`, and an invalid value 422 with the code of its setting, the first in the order " +
			"of the settings when several are refused, and nothing changes then.",
		Tags:     []string{"Admin"},
		Security: sessionSecurity(),
		Errors: []int{
			http.StatusUnauthorized, http.StatusForbidden, http.StatusConflict, http.StatusUnprocessableEntity,
		},
	}, func(ctx context.Context, in *updateInstanceSettingsInput) (*instanceSettingsOutput, error) {
		principal, err := requireAdmin(ctx)
		if err != nil {
			return nil, err
		}

		groups, err := deps.Settings.Update(ctx, deps.Store, principal.UserID, settings.Patch(in.Body))

		switch {
		case errors.Is(err, settings.ErrLocked):
			return nil, codedProblem(http.StatusConflict, settings.ErrLocked)
		case errors.Is(err, preferences.ErrLanguageUnsupported):
			return nil, codedProblem(http.StatusUnprocessableEntity, preferences.ErrLanguageUnsupported)
		case err != nil:
			return nil, fmt.Errorf("update instance settings: %w", err)
		}

		return &instanceSettingsOutput{Body: instanceSettingsOf(groups)}, nil
	})
}

// instanceSettingsOf returns groups as the API describes them.
func instanceSettingsOf(groups []settings.Group) InstanceSettings {
	out := InstanceSettings{Groups: make([]InstanceSettingsGroup, 0, len(groups))}

	for _, group := range groups {
		g := InstanceSettingsGroup{Key: group.Key, Settings: make([]InstanceSetting, 0, len(group.Settings))}

		for _, setting := range group.Settings {
			g.Settings = append(g.Settings, InstanceSetting{
				Key:      setting.Key,
				Value:    setting.Value,
				Origin:   string(setting.Origin),
				Variable: setting.Variable,
			})
		}

		out.Groups = append(out.Groups, g)
	}

	return out
}
