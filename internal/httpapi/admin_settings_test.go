package httpapi

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/config"
	"github.com/gauthier-se/verve/internal/settings"
	"github.com/gauthier-se/verve/internal/store"
)

// adminSettingsPath is the path of the instance settings operations.
const adminSettingsPath = "/api/v1/admin/settings"

// The problems of a refused setting.
const (
	settingLockedBody       = `{"type":"about:blank","title":"Conflict","status":409,"code":"setting_locked"}`
	languageUnsupportedBody = `{"type":"about:blank","title":"Unprocessable Entity","status":422,"code":"language_unsupported"}`
)

// The settings of an instance that neither the environment nor an admin set.
const defaultSettings = `{"groups": [{"key": "general", "settings": [
	{"key": "public_url", "value": null, "origin": "default"},
	{"key": "default_language", "value": "en", "origin": "default"}
]}]}`

// frenchSettings are the settings of an instance whose admin chose French as the default language.
const frenchSettings = `{"groups": [{"key": "general", "settings": [
	{"key": "public_url", "value": null, "origin": "default"},
	{"key": "default_language", "value": "fr", "origin": "admin"}
]}]}`

// adminSettingsTest is an authTest with the session cookies of a member alice and an admin root.
type adminSettingsTest struct {
	authTest

	root                    store.User
	aliceCookie, rootCookie string
}

// newAdminSettingsTest returns an adminSettingsTest on a fresh store.
func newAdminSettingsTest(t *testing.T) adminSettingsTest {
	t.Helper()

	s := adminSettingsTest{authTest: newAuthTest(t)}
	s.root = s.mustCreateUser(t, "root", store.RoleAdmin)
	s.aliceCookie = s.mustCreateCookie(t, s.mustCreateUser(t, "alice", store.RoleMember))
	s.rootCookie = s.mustCreateCookie(t, s.root)

	return s
}

// handlerFor returns the handler of a server started on the store of s with the configuration of
// the environment environ and of a YAML file holding yaml, none when yaml is empty.
func (s adminSettingsTest) handlerFor(t *testing.T, environ map[string]string, yaml string) http.Handler {
	t.Helper()

	opts := config.LoadOptions{Env: environ}

	if yaml != "" {
		opts.File = filepath.Join(t.TempDir(), "verve.yaml")
		require.NoError(t, os.WriteFile(opts.File, []byte(yaml), 0o600))
	}

	cfg, err := config.Load(opts)
	require.NoError(t, err)

	deps := s.deps(t, "")
	deps.Settings = settings.New(cfg)

	return NewHandler(deps)
}

// events returns the instance.settings_changed events, newest first.
func (s adminSettingsTest) events(t *testing.T) []store.AuditEvent {
	t.Helper()

	events, err := s.store.AuditEvents().List(t.Context(),
		store.AuditEventsFilter{Type: "instance.settings_changed"}, store.PageRequest{Limit: 10})
	require.NoError(t, err)

	return events
}

// patchSettings sends body as PATCH /api/v1/admin/settings on h from the phone, as the web app
// sends it, with the cookies, and returns the response.
func patchSettings(t *testing.T, h http.Handler, body string, cookies ...string) *httptest.ResponseRecorder {
	t.Helper()

	return accountRequest(t, h, http.MethodPatch, adminSettingsPath, body, cookies...)
}

// requireSettings checks that GET /api/v1/admin/settings answers want on h for the admin of s.
func (s adminSettingsTest) requireSettings(t *testing.T, h http.Handler, want string) {
	t.Helper()

	rec := getWith(t, h, adminSettingsPath, s.rootCookie)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, "application/json", rec.Header().Get("Content-Type"))
	require.JSONEq(t, want, rec.Body.String())
}

// Given an admin, when they call GET /api/v1/admin/settings, then it answers the group general with
// public_url and default_language, each with its key, its value and its origin: public_url from
// VERVE_PUBLIC_URL or public_url in the YAML file, with the origin environment and the variable
// VERVE_PUBLIC_URL, else null with the origin default, and default_language en with the origin
// default.
func TestAdminSettings_GetAnswersTheGeneralGroup(t *testing.T) {
	t.Parallel()

	fromEnvironment := `{"groups": [{"key": "general", "settings": [
		{"key": "public_url", "value": "https://verve.example.com", "origin": "environment", "variable": "VERVE_PUBLIC_URL"},
		{"key": "default_language", "value": "en", "origin": "default"}
	]}]}`

	for _, tt := range []struct {
		name    string
		environ map[string]string
		yaml    string
		want    string
	}{
		{name: "Defaults", want: defaultSettings},
		{
			name:    "PublicURLFromTheEnvironment",
			environ: map[string]string{"VERVE_PUBLIC_URL": "https://verve.example.com"},
			want:    fromEnvironment,
		},
		{name: "PublicURLFromTheYAMLFile", yaml: "public_url: https://verve.example.com\n", want: fromEnvironment},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			s := newAdminSettingsTest(t)

			s.requireSettings(t, s.handlerFor(t, tt.environ, tt.yaml), tt.want)
		})
	}
}

// Given a member, then both operations answer 403 forbidden, and without a session 401
// unauthorized. Nothing changes then.
func TestAdminSettings_MemberIsForbiddenAndNoSessionIsUnauthorized(t *testing.T) {
	t.Parallel()

	s := newAdminSettingsTest(t)
	h := s.handlerFor(t, nil, "")
	forbidden := `{"type":"about:blank","title":"Forbidden","status":403,"code":"forbidden"}`

	rec := getWith(t, h, adminSettingsPath, s.aliceCookie)
	require.Equal(t, http.StatusForbidden, rec.Code)
	require.JSONEq(t, forbidden, rec.Body.String())

	rec = patchSettings(t, h, `{"default_language": "fr"}`, s.aliceCookie)
	require.Equal(t, http.StatusForbidden, rec.Code)
	require.JSONEq(t, forbidden, rec.Body.String())

	rec = getWith(t, h, adminSettingsPath)
	require.Equal(t, http.StatusUnauthorized, rec.Code)
	require.JSONEq(t, unauthorizedBody, rec.Body.String())

	rec = patchSettings(t, h, `{"default_language": "fr"}`)
	require.Equal(t, http.StatusUnauthorized, rec.Code)
	require.JSONEq(t, unauthorizedBody, rec.Body.String())

	s.requireSettings(t, h, defaultSettings)
	require.Empty(t, s.events(t))
}

// Given an admin who sends {"default_language": "fr"}, then it is fr with the origin admin, answered
// as GET does, stored and applied without restart: the next GET and a server started again on the
// same database answer it. null then removes the admin value, which gives en with the origin default
// back.
func TestAdminSettings_PatchSetsAndRemovesTheDefaultLanguage(t *testing.T) {
	t.Parallel()

	s := newAdminSettingsTest(t)
	h := s.handlerFor(t, nil, "")

	rec := patchSettings(t, h, `{"default_language": "fr"}`, s.rootCookie)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, "application/json", rec.Header().Get("Content-Type"))
	require.JSONEq(t, frenchSettings, rec.Body.String())

	s.requireSettings(t, h, frenchSettings)
	s.requireSettings(t, s.handlerFor(t, nil, ""), frenchSettings)

	rec = patchSettings(t, h, `{"default_language": null}`, s.rootCookie)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, defaultSettings, rec.Body.String())

	s.requireSettings(t, h, defaultSettings)
}

// Given a body without a setting, then PATCH answers the settings as GET does and changes nothing.
func TestAdminSettings_PatchWithoutASettingKeepsThem(t *testing.T) {
	t.Parallel()

	s := newAdminSettingsTest(t)
	h := s.handlerFor(t, nil, "")
	require.Equal(t, http.StatusOK, patchSettings(t, h, `{"default_language": "fr"}`, s.rootCookie).Code)

	rec := patchSettings(t, h, `{}`, s.rootCookie)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, frenchSettings, rec.Body.String())
	require.Len(t, s.events(t), 1)
}

// Given a refused setting, then PATCH answers its error and changes nothing, even with a valid
// setting beside it: public_url always answers 409 setting_locked, set by the environment or not,
// null included, and a language other than en or fr 422 language_unsupported.
func TestAdminSettings_PatchRefusesAndChangesNothing(t *testing.T) {
	t.Parallel()

	for _, tt := range []struct {
		name    string
		environ map[string]string
		body    string
		want    string
	}{
		{name: "PublicURL", body: `{"public_url": "https://verve.example.com"}`, want: settingLockedBody},
		{name: "PublicURLNull", body: `{"public_url": null}`, want: settingLockedBody},
		{
			name:    "PublicURLFromTheEnvironment",
			environ: map[string]string{"VERVE_PUBLIC_URL": "https://verve.example.com"},
			body:    `{"public_url": "https://other.example.com"}`,
			want:    settingLockedBody,
		},
		{name: "UnsupportedLanguage", body: `{"default_language": "de"}`, want: languageUnsupportedBody},
		{name: "RegionalLanguage", body: `{"default_language": "fr-FR"}`, want: languageUnsupportedBody},
		{
			name: "ValidLanguageBesideALockedPublicURL",
			body: `{"default_language": "fr", "public_url": "https://verve.example.com"}`,
			want: settingLockedBody,
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			s := newAdminSettingsTest(t)
			h := s.handlerFor(t, tt.environ, "")
			before := getWith(t, h, adminSettingsPath, s.rootCookie).Body.String()

			rec := patchSettings(t, h, tt.body, s.rootCookie)
			require.Equal(t, "application/problem+json", rec.Header().Get("Content-Type"))
			require.JSONEq(t, tt.want, rec.Body.String())

			s.requireSettings(t, h, before)
			require.Empty(t, s.events(t))
		})
	}
}

// Given a key that no setting has, or a value that is not a string or null, then PATCH answers 422
// and changes nothing.
func TestAdminSettings_PatchRefusesWhatTheSchemaDoesNotDescribe(t *testing.T) {
	t.Parallel()

	for _, body := range []string{
		`{"unknown": "x"}`,
		`{"default_language": "fr", "unknown": "x"}`,
		`{"default_language": 5}`,
		`["default_language"]`,
	} {
		t.Run(body, func(t *testing.T) {
			t.Parallel()

			s := newAdminSettingsTest(t)
			h := s.handlerFor(t, nil, "")

			rec := patchSettings(t, h, body, s.rootCookie)
			require.Equal(t, http.StatusUnprocessableEntity, rec.Code, rec.Body.String())

			s.requireSettings(t, h, defaultSettings)
			require.Empty(t, s.events(t))
		})
	}
}

// Given a change, then instance.settings_changed is recorded with the admin as actor, no subject, the
// client of the request, and the keys whose value changed in the payload, never the values. A
// request that changes no value records nothing.
func TestAdminSettings_PatchRecordsTheChangedKeys(t *testing.T) {
	t.Parallel()

	s := newAdminSettingsTest(t)
	h := s.handlerFor(t, nil, "")

	require.Equal(t, http.StatusOK, patchSettings(t, h, `{"default_language": null}`, s.rootCookie).Code)
	require.Empty(t, s.events(t))

	require.Equal(t, http.StatusOK, patchSettings(t, h, `{"default_language": "fr"}`, s.rootCookie).Code)

	events := s.events(t)
	require.Len(t, events, 1)
	require.Equal(t, s.root.ID, events[0].ActorID)
	require.Zero(t, events[0].SubjectID)
	require.Equal(t, "203.0.113.7", events[0].ClientIP)
	require.Equal(t, userAgent, events[0].UserAgent)
	require.JSONEq(t, `{"keys": ["default_language"]}`, string(events[0].Payload))

	require.Equal(t, http.StatusOK, patchSettings(t, h, `{"default_language": "fr"}`, s.rootCookie).Code)
	require.Len(t, s.events(t), 1)
}
