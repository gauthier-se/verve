package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/aggregate"
	"github.com/gauthier-se/verve/internal/store"
)

// preferencesPath is the path of the preferences operations.
const preferencesPath = "/api/v1/account/preferences"

// timezoneInvalidBody is the problem of a timezone that is not an IANA name.
const timezoneInvalidBody = `{"type":"about:blank","title":"Unprocessable Entity","status":422,"code":"timezone_invalid"}`

// patchPreferences sends body as PATCH /api/v1/account/preferences on h, an instance without a public
// URL, as the web app sends it, with the cookies, and returns the response.
func patchPreferences(t *testing.T, h http.Handler, body string, cookies ...string) *httptest.ResponseRecorder {
	t.Helper()

	r := httptest.NewRequestWithContext(t.Context(), http.MethodPatch, "http://example.com"+preferencesPath,
		strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Verve-Csrf", "1")
	r.Header.Set("Origin", "http://example.com")

	return serveWith(h, r, cookies...)
}

// noPreferences are the preferences of a user who set none.
const noPreferences = `{
	"timezone": null,
	"language": null,
	"unitSystem": null,
	"units": {"weight": null, "distance": null, "height": null, "energy": null, "temperature": null, "elevation": null},
	"theme": null,
	"weekStart": null,
	"sleepWindowStart": null,
	"staleThresholdHours": null,
	"goals": {"steps": null, "sleepMinutes": null, "exerciseMinutesPerWeek": null},
	"heartRate": {"maxHeartRate": null, "restingHeartRate": null, "zoneMethod": null, "zoneBounds": null},
	"todayLayout": null
}`

// specExample is the example of the Data and API notes of User preferences and profile.
const specExample = `{
	"timezone": "Europe/Paris",
	"language": null,
	"unitSystem": "metric",
	"units": {"weight": null, "distance": null, "height": null, "energy": "kJ", "temperature": null, "elevation": null},
	"theme": "dark",
	"weekStart": "monday",
	"sleepWindowStart": null,
	"staleThresholdHours": null,
	"goals": {"steps": 8000, "sleepMinutes": null, "exerciseMinutesPerWeek": null},
	"heartRate": {"maxHeartRate": null, "restingHeartRate": null, "zoneMethod": "karvonen", "zoneBounds": null},
	"todayLayout": null
}`

// withPreferences returns the JSON of the preferences of a user who set none, with the fields of
// set replacing theirs.
func withPreferences(t *testing.T, set string) string {
	t.Helper()

	var prefs, fields map[string]any
	require.NoError(t, json.Unmarshal([]byte(noPreferences), &prefs))
	require.NoError(t, json.Unmarshal([]byte(set), &fields))

	for k, v := range fields {
		prefs[k] = v
	}

	data, err := json.Marshal(prefs)
	require.NoError(t, err)

	return string(data)
}

// requirePreferences checks that rec answers 200 with the preferences of a user who set none, with
// the fields of set, a JSON object, replacing theirs.
func requirePreferences(t *testing.T, rec *httptest.ResponseRecorder, set string) {
	t.Helper()

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, "application/json", rec.Header().Get("Content-Type"))
	require.JSONEq(t, withPreferences(t, set), rec.Body.String())
}

// requireTimezoneBody checks that rec answers 200 with the preferences of timezone, given as JSON,
// and no other preference.
func requireTimezoneBody(t *testing.T, rec *httptest.ResponseRecorder, timezone string) {
	t.Helper()

	requirePreferences(t, rec, `{"timezone":`+timezone+`}`)
}

// recordingQueue is the job queue of a server, which records the recompute jobs instead of storing
// them, so that each recomputation of the aggregates of a user queues one, and fails with err.
type recordingQueue struct {
	mu   sync.Mutex
	jobs []store.NewJob
	err  error
}

func (q *recordingQueue) Enqueue(_ context.Context, _ store.Repositories, job store.NewJob) (store.Job, error) {
	q.mu.Lock()
	defer q.mu.Unlock()

	if q.err != nil {
		return store.Job{}, q.err
	}

	q.jobs = append(q.jobs, job)

	return store.Job{}, nil
}

// recomputations returns the number of recompute jobs queued for user.
func (q *recordingQueue) recomputations(user store.User) int {
	q.mu.Lock()
	defer q.mu.Unlock()

	count := 0

	for _, job := range q.jobs {
		if job.Kind == aggregate.KindRecompute && job.SerialKey == aggregate.SerialKey(user.ID) {
			count++
		}
	}

	return count
}

// handlerWithQueue returns the handler of a server on the store of a whose jobs go to queue.
func (a authTest) handlerWithQueue(t *testing.T, queue *recordingQueue) http.Handler {
	t.Helper()

	deps := a.deps(t, "")
	deps.Jobs = queue

	return NewHandler(deps)
}

// Given a user who set no preference, when they call GET /api/v1/account/preferences, then it
// answers every field, each null, and units, goals and heartRate as objects whose fields are all
// null (criterion 1).
func TestPreferences_NewUserHasEveryPreferenceNull(t *testing.T) {
	t.Parallel()

	a := newAuthTest(t)
	cookie := "verve_session=" + a.mustCreateSession(t, a.mustCreateUser(t, "alice", store.RoleMember))

	rec := getWith(t, a.handler(t, ""), preferencesPath, cookie)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, noPreferences, rec.Body.String())
}

// Given the example of the Data and API notes, when a PATCH sends it, then it stores every
// preference and answers them as GET does (criterion 2).
func TestPreferences_TheExampleOfTheSpecRoundTrips(t *testing.T) {
	t.Parallel()

	a := newAuthTest(t)
	h := a.handler(t, "")
	cookie := "verve_session=" + a.mustCreateSession(t, a.mustCreateUser(t, "alice", store.RoleMember))

	rec := patchPreferences(t, h, specExample, cookie)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, specExample, rec.Body.String())

	rec = getWith(t, h, preferencesPath, cookie)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, specExample, rec.Body.String())
}

// Given a user with preferences, when a PATCH sends some preferences, then it stores them, keeps the
// ones left out and unsets the ones given as null (criterion 2). Every scalar and the Today layout
// round-trip, the cards in their order.
func TestPreferences_PatchKeepsThePreferencesLeftOutAndUnsetsNull(t *testing.T) {
	t.Parallel()

	a := newAuthTest(t)
	h := a.handler(t, "")
	cookie := "verve_session=" + a.mustCreateSession(t, a.mustCreateUser(t, "alice", store.RoleMember))

	every := `{
		"timezone": "Asia/Tokyo",
		"language": "fr",
		"unitSystem": "imperial",
		"theme": "light",
		"weekStart": "sunday",
		"sleepWindowStart": 20,
		"staleThresholdHours": 48,
		"todayLayout": [{"card": "sleep", "hidden": false}, {"card": "steps", "hidden": true}]
	}`

	requirePreferences(t, patchPreferences(t, h, every, cookie), every)

	kept := `{
		"timezone": "Asia/Tokyo",
		"language": "en",
		"unitSystem": "imperial",
		"theme": null,
		"weekStart": "sunday",
		"sleepWindowStart": null,
		"staleThresholdHours": 48,
		"todayLayout": null
	}`

	rec := patchPreferences(t, h, `{"language":"en","theme":null,"sleepWindowStart":null,"todayLayout":null}`, cookie)
	requirePreferences(t, rec, kept)
	requirePreferences(t, getWith(t, h, preferencesPath, cookie), kept)
}

// Given units, goals or heartRate in a PATCH, then the object replaces the stored one as a whole: its
// fields left out or null are unset, and null for the object unsets all of them (criterion 3).
func TestPreferences_PatchReplacesAnObjectAsAWhole(t *testing.T) {
	t.Parallel()

	a := newAuthTest(t)
	h := a.handler(t, "")
	cookie := "verve_session=" + a.mustCreateSession(t, a.mustCreateUser(t, "alice", store.RoleMember))

	for _, tc := range []struct {
		name, every, some, someStored string
	}{
		{
			name:       "units",
			every:      `{"weight": "st", "distance": "mi", "height": "ftin", "energy": "kJ", "temperature": "degF", "elevation": "ft"}`,
			some:       `{"energy": "kcal", "weight": null}`,
			someStored: `{"weight": null, "distance": null, "height": null, "energy": "kcal", "temperature": null, "elevation": null}`,
		},
		{
			name:       "goals",
			every:      `{"steps": 12000, "sleepMinutes": 450, "exerciseMinutesPerWeek": 200}`,
			some:       `{"sleepMinutes": 480}`,
			someStored: `{"steps": null, "sleepMinutes": 480, "exerciseMinutesPerWeek": null}`,
		},
		{
			name:       "heartRate",
			every:      `{"maxHeartRate": 190, "restingHeartRate": 50, "zoneMethod": "custom", "zoneBounds": [110, 130, 150, 170, 180]}`,
			some:       `{"zoneMethod": "karvonen", "zoneBounds": null}`,
			someStored: `{"maxHeartRate": null, "restingHeartRate": null, "zoneMethod": "karvonen", "zoneBounds": null}`,
		},
	} {
		var none map[string]any
		require.NoError(t, json.Unmarshal([]byte(noPreferences), &none))

		noFields, err := json.Marshal(none[tc.name])
		require.NoError(t, err)

		rec := patchPreferences(t, h, fmt.Sprintf(`{%q: %s}`, tc.name, tc.every), cookie)
		requirePreferences(t, rec, fmt.Sprintf(`{%q: %s}`, tc.name, tc.every))

		rec = patchPreferences(t, h, fmt.Sprintf(`{%q: %s}`, tc.name, tc.some), cookie)
		requirePreferences(t, rec, fmt.Sprintf(`{%q: %s}`, tc.name, tc.someStored))

		rec = patchPreferences(t, h, fmt.Sprintf(`{%q: null}`, tc.name), cookie)
		requirePreferences(t, rec, fmt.Sprintf(`{%q: %s}`, tc.name, noFields))

		rec = patchPreferences(t, h, fmt.Sprintf(`{%q: %s}`, tc.name, tc.every), cookie)
		requirePreferences(t, rec, fmt.Sprintf(`{%q: %s}`, tc.name, tc.every))

		rec = patchPreferences(t, h, fmt.Sprintf(`{%q: {}}`, tc.name), cookie)
		requirePreferences(t, rec, fmt.Sprintf(`{%q: %s}`, tc.name, noFields))
	}
}

// Given a value out of its list or range, then PATCH answers 422 with the code of its field, the
// first in the order of the table when several are invalid, and changes nothing (criteria 4 to 6).
func TestPreferences_PatchRefusesAValueOutOfItsListOrRangeWithTheCodeOfItsField(t *testing.T) {
	t.Parallel()

	a := newAuthTest(t)
	h := a.handler(t, "")
	cookie := "verve_session=" + a.mustCreateSession(t, a.mustCreateUser(t, "alice", store.RoleMember))

	requirePreferences(t, patchPreferences(t, h, specExample, cookie), specExample)

	for _, tc := range []struct {
		body, code string
	}{
		{`{"timezone": "Mars/Olympus_Mons"}`, "timezone_invalid"},
		{`{"language": "de"}`, "language_unsupported"},
		{`{"unitSystem": "si"}`, "unit_system_invalid"},
		{`{"units": {"height": "ft"}}`, "units_invalid"},
		{`{"theme": "auto"}`, "theme_invalid"},
		{`{"weekStart": "saturday"}`, "week_start_invalid"},
		{`{"sleepWindowStart": 24}`, "sleep_window_start_invalid"},
		{`{"sleepWindowStart": -1}`, "sleep_window_start_invalid"},
		{`{"staleThresholdHours": 0}`, "stale_threshold_hours_invalid"},
		{`{"staleThresholdHours": 169}`, "stale_threshold_hours_invalid"},
		{`{"goals": {"steps": 100001}}`, "goals_invalid"},
		{`{"goals": {"sleepMinutes": 59}}`, "goals_invalid"},
		{`{"heartRate": {"maxHeartRate": 241}}`, "heart_rate_invalid"},
		{`{"heartRate": {"zoneMethod": "custom"}}`, "heart_rate_invalid"},
		{`{"heartRate": {"zoneBounds": [50, 60, 70, 80]}}`, "heart_rate_invalid"},
		{`{"heartRate": {"zoneMethod": "custom", "zoneBounds": [29, 100, 150, 200, 240]}}`, "heart_rate_invalid"},
		{`{"todayLayout": [{"card": "mood", "hidden": false}]}`, "today_layout_invalid"},
		{`{"todayLayout": [{"card": "sleep", "hidden": false}, {"card": "sleep", "hidden": true}]}`, "today_layout_invalid"},
		{`{"theme": "auto", "language": "de", "todayLayout": [{"card": "mood", "hidden": false}]}`, "language_unsupported"},
		{`{"heartRate": {"restingHeartRate": 20}, "goals": {"steps": 0}, "unitSystem": "metric"}`, "goals_invalid"},
	} {
		rec := patchPreferences(t, h, tc.body, cookie)

		require.Equal(t, http.StatusUnprocessableEntity, rec.Code, tc.body)
		require.Equal(t, "application/problem+json", rec.Header().Get("Content-Type"), tc.body)
		require.JSONEq(t, fmt.Sprintf(`{"type":"about:blank","title":"Unprocessable Entity","status":422,"code":%q}`,
			tc.code), rec.Body.String(), tc.body)
	}

	requirePreferences(t, getWith(t, h, preferencesPath, cookie), specExample)
}

// Given a PATCH that changes the timezone and another preference, then both are stored in one
// transaction, and the aggregates are recomputed when the effective timezone changes. An invalid
// value of the other preference leaves the timezone unchanged and recomputes nothing, and
// timezone: null unsets the timezone, which gives UTC back and recomputes the aggregates (criterion
// 7).
func TestPreferences_TimezoneAndAnotherPreferenceShareATransaction(t *testing.T) {
	t.Parallel()

	a := newAuthTest(t)
	queue := &recordingQueue{}
	h := a.handlerWithQueue(t, queue)
	alice := a.mustCreateUser(t, "alice", store.RoleMember)
	cookie := "verve_session=" + a.mustCreateSession(t, alice)

	for _, step := range []struct {
		name, body, want string
		recomputations   int
	}{
		{"both stored", `{"timezone": "Europe/Paris", "theme": "dark"}`, `{"timezone": "Europe/Paris", "theme": "dark"}`, 1},
		{"another preference", `{"theme": "light"}`, `{"timezone": "Europe/Paris", "theme": "light"}`, 1},
		{"same timezone", `{"timezone": "Europe/Paris", "language": "fr"}`, `{"timezone": "Europe/Paris", "theme": "light", "language": "fr"}`, 1},
		{"new timezone", `{"timezone": "Asia/Tokyo"}`, `{"timezone": "Asia/Tokyo", "theme": "light", "language": "fr"}`, 2},
		{"no timezone", `{"timezone": null}`, `{"timezone": null, "theme": "light", "language": "fr"}`, 3},
		{"UTC without a timezone", `{"timezone": "UTC"}`, `{"timezone": "UTC", "theme": "light", "language": "fr"}`, 3},
	} {
		requirePreferences(t, patchPreferences(t, h, step.body, cookie), step.want)
		require.Equal(t, step.recomputations, queue.recomputations(alice), step.name)
	}

	rec := patchPreferences(t, h, `{"timezone": "Asia/Tokyo", "theme": "auto"}`, cookie)
	require.Equal(t, http.StatusUnprocessableEntity, rec.Code, rec.Body.String())
	require.Equal(t, 3, queue.recomputations(alice))

	queue.err = errors.New("disk on fire")

	rec = patchPreferences(t, h, `{"timezone": "Asia/Tokyo", "language": "en"}`, cookie)
	require.Equal(t, http.StatusInternalServerError, rec.Code, rec.Body.String())

	requirePreferences(t, getWith(t, h, preferencesPath, cookie), `{"timezone": "UTC", "theme": "light", "language": "fr"}`)
}

// Given the OpenAPI spec, then every field of the body of PATCH /api/v1/account/preferences is
// optional and takes null, so that the generated client sends a field, null, or nothing.
func TestPreferences_PatchFieldsAreOptionalAndNullableInTheSpec(t *testing.T) {
	t.Parallel()

	rec := serve(t, apiHandler(), http.MethodGet, "/api/openapi.json")
	require.Equal(t, http.StatusOK, rec.Code)

	var spec struct {
		Components struct {
			Schemas map[string]struct {
				Required   []string                   `json:"required"`
				Properties map[string]json.RawMessage `json:"properties"`
			} `json:"schemas"`
		} `json:"components"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &spec))

	body := spec.Components.Schemas["UpdatePreferencesInputBody"]
	require.Empty(t, body.Required)

	var fields []string

	for name, raw := range body.Properties {
		fields = append(fields, name)

		var property struct {
			Type  any `json:"type"`
			AnyOf []struct {
				Type string `json:"type"`
			} `json:"anyOf"`
		}
		require.NoError(t, json.Unmarshal(raw, &property), name)

		nullable := false
		if types, ok := property.Type.([]any); ok {
			nullable = len(types) == 2 && types[1] == "null"
		}

		for _, option := range property.AnyOf {
			nullable = nullable || option.Type == "null"
		}

		require.True(t, nullable, "%s takes null: %s", name, raw)
	}

	require.ElementsMatch(t, []string{
		"timezone", "language", "unitSystem", "units", "theme", "weekStart", "sleepWindowStart",
		"staleThresholdHours", "goals", "heartRate", "todayLayout",
	}, fields)
}

// Given a valid IANA name, then PATCH /api/v1/account/preferences stores it and answers the
// preferences, which GET then returns. Given a body without the timezone, then it is unchanged. The
// other users keep theirs.
func TestPreferences_PatchStoresAValidTimezone(t *testing.T) {
	t.Parallel()

	a := newAuthTest(t)
	h := a.handler(t, "")
	alice := "verve_session=" + a.mustCreateSession(t, a.mustCreateUser(t, "alice", store.RoleMember))
	bob := "verve_session=" + a.mustCreateSession(t, a.mustCreateUser(t, "bob", store.RoleMember))

	requireTimezoneBody(t, patchPreferences(t, h, `{"timezone":"Europe/Paris"}`, alice), `"Europe/Paris"`)
	requireTimezoneBody(t, getWith(t, h, preferencesPath, alice), `"Europe/Paris"`)

	requireTimezoneBody(t, patchPreferences(t, h, `{"timezone":"America/New_York"}`, alice), `"America/New_York"`)
	requireTimezoneBody(t, patchPreferences(t, h, `{}`, alice), `"America/New_York"`)
	requireTimezoneBody(t, getWith(t, h, preferencesPath, alice), `"America/New_York"`)

	requireTimezoneBody(t, getWith(t, h, preferencesPath, bob), "null")
}

// Given a name that is not an IANA timezone, then PATCH /api/v1/account/preferences answers 422
// timezone_invalid, and the user keeps the timezone they had.
func TestPreferences_PatchRejectsAnInvalidTimezone(t *testing.T) {
	t.Parallel()

	a := newAuthTest(t)
	h := a.handler(t, "")
	cookie := "verve_session=" + a.mustCreateSession(t, a.mustCreateUser(t, "alice", store.RoleMember))

	requireTimezoneBody(t, patchPreferences(t, h, `{"timezone":"Europe/Paris"}`, cookie), `"Europe/Paris"`)

	for _, name := range []string{"Mars/Olympus_Mons", "", "Local", "../../etc/passwd"} {
		rec := patchPreferences(t, h, fmt.Sprintf(`{"timezone":%q}`, name), cookie)

		require.Equal(t, http.StatusUnprocessableEntity, rec.Code, name)
		require.Equal(t, "application/problem+json", rec.Header().Get("Content-Type"), name)
		require.JSONEq(t, timezoneInvalidBody, rec.Body.String(), name)
	}

	requireTimezoneBody(t, getWith(t, h, preferencesPath, cookie), `"Europe/Paris"`)
}

// Given no session, then GET and PATCH /api/v1/account/preferences answer 401 unauthorized.
func TestPreferences_RequireASession(t *testing.T) {
	t.Parallel()

	h := newAuthTest(t).handler(t, "")

	for _, rec := range []*httptest.ResponseRecorder{
		getWith(t, h, preferencesPath),
		patchPreferences(t, h, `{"timezone":"Europe/Paris"}`),
	} {
		require.Equal(t, http.StatusUnauthorized, rec.Code)
		require.JSONEq(t, unauthorizedBody, rec.Body.String())
	}
}

// Given GET /api/v1/auth/me, then it includes the timezone: null for a new user, and the IANA name
// once the user stored one.
func TestPreferences_MeIncludesTheTimezone(t *testing.T) {
	t.Parallel()

	a := newAuthTest(t)
	h := a.handler(t, "")
	user := a.mustCreateUser(t, "alice", store.RoleMember)
	cookie := "verve_session=" + a.mustCreateSession(t, user)
	want := `{"id":%d,"username":"alice","email":"alice@example.com","role":"member","timezone":%s}`

	rec := getWith(t, h, "/api/v1/auth/me", cookie)
	require.Equal(t, http.StatusOK, rec.Code)
	require.JSONEq(t, fmt.Sprintf(want, user.ID, "null"), rec.Body.String())

	requireTimezoneBody(t, patchPreferences(t, h, `{"timezone":"Asia/Kathmandu"}`, cookie), `"Asia/Kathmandu"`)

	rec = getWith(t, h, "/api/v1/auth/me", cookie)
	require.Equal(t, http.StatusOK, rec.Code)
	require.JSONEq(t, fmt.Sprintf(want, user.ID, `"Asia/Kathmandu"`), rec.Body.String())
}

// Given a user with a timezone, then the login answers it, as GET /api/v1/auth/me does: the web app
// keeps the user of the login as the user of the session.
func TestPreferences_LoginAnswersTheTimezone(t *testing.T) {
	t.Parallel()

	a := newAuthTest(t)
	alice := a.mustCreateAlice(t)

	_, err := a.store.Preferences().Set(t.Context(), alice.ID, store.Preferences{Timezone: "Europe/Paris"})
	require.NoError(t, err)

	rec := loginAt(t, a.handler(t, ""), phoneAddr, "alice", alicePassword)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, fmt.Sprintf(`{"id":%d,"username":"alice","email":"alice@example.com","role":"member",`+
		`"timezone":"Europe/Paris"}`, alice.ID), rec.Body.String())
}
