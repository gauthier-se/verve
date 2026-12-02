package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/store"
)

// haeAutomationsPath is the path of the Health Auto Export automations.
const haeAutomationsPath = "/api/v1/ingest/health-auto-export/automations"

// haeAutomationsTest is an ingestTest with the user bob.
type haeAutomationsTest struct {
	ingestTest

	bob store.User
}

func newHAEAutomationsTest(t *testing.T) haeAutomationsTest {
	t.Helper()

	a := haeAutomationsTest{ingestTest: newIngestTest(t)}
	a.bob = a.mustCreateUser(t, "bob", store.RoleMember)

	return a
}

// request sends method on path with the session of alice, as the web app does.
func (a haeAutomationsTest) request(t *testing.T, method, path string) *httptest.ResponseRecorder {
	t.Helper()

	return accountRequest(t, a.handler(t, a.inbox()), method, path, "", a.aliceCookie)
}

// Given automations of two users, when a user lists them with a session or a token with the read
// scope, then they get their own, newest request first, each with its id, name and lastRequestAt,
// and lastCompletedAt and lastDataAt left out until set. A user without automation gets an empty
// list.
func TestHAEAutomations_List_ReturnsTheAutomationsOfTheUserNewestRequestFirst(t *testing.T) {
	t.Parallel()

	a := newHAEAutomationsTest(t)
	ctx := t.Context()
	automations := a.store.HAEAutomations()

	require.NoError(t, automations.RecordRequest(ctx, a.alice.ID, "old", "Verve events"))
	require.NoError(t, automations.RecordCompleted(ctx, a.alice.ID, "old", false))
	a.clock.Advance(time.Hour)
	require.NoError(t, automations.RecordRequest(ctx, a.bob.ID, "bobs", "Bob"))
	a.clock.Advance(time.Hour)
	require.NoError(t, automations.RecordRequest(ctx, a.alice.ID, "new", "Verve metrics"))
	require.NoError(t, automations.RecordCompleted(ctx, a.alice.ID, "new", true))

	want := `{"items":[` +
		`{"id":"new","name":"Verve metrics","lastRequestAt":"2026-11-04T10:00:00Z",` +
		`"lastCompletedAt":"2026-11-04T10:00:00Z","lastDataAt":"2026-11-04T10:00:00Z"},` +
		`{"id":"old","name":"Verve events","lastRequestAt":"2026-11-04T08:00:00Z",` +
		`"lastCompletedAt":"2026-11-04T08:00:00Z"}]}`

	h := a.handler(t, a.inbox())

	rec := accountRequest(t, h, http.MethodGet, haeAutomationsPath, "", a.aliceCookie)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, want, rec.Body.String())

	token, _ := a.mustCreateToken(t, a.alice, time.Time{}, store.ScopeRead)
	rec = bearerRequest(t, h, http.MethodGet, haeAutomationsPath, "", token)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, want, rec.Body.String())

	carol := a.mustCreateUser(t, "carol", store.RoleMember)
	rec = accountRequest(t, h, http.MethodGet, haeAutomationsPath, "", "verve_session="+a.mustCreateSession(t, carol))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, `{"items":[]}`, rec.Body.String())
}

// Given a token with only the ingest scope, then listing answers 403 scope_missing, and without a
// session or a token 401.
func TestHAEAutomations_List_RequiresTheReadScope(t *testing.T) {
	t.Parallel()

	a := newHAEAutomationsTest(t)
	h := a.handler(t, a.inbox())
	token, _ := a.mustCreateToken(t, a.alice, time.Time{}, store.ScopeIngest)

	status, code := problemCode(t, bearerRequest(t, h, http.MethodGet, haeAutomationsPath, "", token))
	require.Equal(t, http.StatusForbidden, status)
	require.Equal(t, "scope_missing", code)

	requireProblem(t, accountRequest(t, h, http.MethodGet, haeAutomationsPath, ""), http.StatusUnauthorized, "unauthorized")
}

// Given an automation of the user, when they delete it with a session, then it answers 204 and the
// automation is gone, and the automation of another user stays. An id that the user does not have,
// also one of another user, answers 404 not_found.
func TestHAEAutomations_Delete_ForgetsTheAutomationOfTheUser(t *testing.T) {
	t.Parallel()

	a := newHAEAutomationsTest(t)
	ctx := t.Context()

	require.NoError(t, a.store.HAEAutomations().RecordRequest(ctx, a.alice.ID, "auto-1", "Verve metrics"))
	require.NoError(t, a.store.HAEAutomations().RecordRequest(ctx, a.alice.ID, "auto 2/é", "Verve events"))
	require.NoError(t, a.store.HAEAutomations().RecordRequest(ctx, a.bob.ID, "bobs", "Bob"))

	requireProblem(t, a.request(t, http.MethodDelete, haeAutomationsPath+"/bobs"), http.StatusNotFound, "not_found")
	requireProblem(t, a.request(t, http.MethodDelete, haeAutomationsPath+"/missing"), http.StatusNotFound, "not_found")

	rec := a.request(t, http.MethodDelete, haeAutomationsPath+"/auto-1")
	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())

	rec = a.request(t, http.MethodDelete, haeAutomationsPath+"/auto%202%2F%C3%A9")
	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())

	alice, err := a.store.HAEAutomations().List(ctx, a.alice.ID)
	require.NoError(t, err)
	require.Empty(t, alice)

	bob, err := a.store.HAEAutomations().List(ctx, a.bob.ID)
	require.NoError(t, err)
	require.Equal(t, []string{"bobs"}, haeAutomationIDs(bob))
}

// Given a token, even with every scope, then deleting answers 401. Given a session without the CSRF
// header or with another Origin, then it answers 403 csrf_failed, as every state-changing request.
// Nothing changes then.
func TestHAEAutomations_Delete_RequiresASessionAndTheCSRFChecks(t *testing.T) {
	t.Parallel()

	a := newHAEAutomationsTest(t)
	ctx := t.Context()
	h := a.handler(t, a.inbox())
	path := haeAutomationsPath + "/auto-1"

	require.NoError(t, a.store.HAEAutomations().RecordRequest(ctx, a.alice.ID, "auto-1", "Verve metrics"))

	token, _ := a.mustCreateToken(t, a.alice, time.Time{}, store.ScopeRead, store.ScopeIngest)
	requireProblem(t, bearerRequest(t, h, http.MethodDelete, path, "", token), http.StatusUnauthorized, "unauthorized")
	requireProblem(t, accountRequest(t, h, http.MethodDelete, path, ""), http.StatusUnauthorized, "unauthorized")

	for name, headers := range map[string]map[string]string{
		"WithoutTheHeader": {"Origin": "http://example.com"},
		"OtherOrigin":      {"Verve-Csrf": "1", "Origin": "https://evil.example"},
	} {
		r := httptest.NewRequestWithContext(t.Context(), http.MethodDelete, "http://example.com"+path, strings.NewReader(""))

		for key, value := range headers {
			r.Header.Set(key, value)
		}

		status, code := problemCode(t, serveWith(h, r, a.aliceCookie))
		require.Equal(t, http.StatusForbidden, status, name)
		require.Equal(t, "csrf_failed", code, name)
	}

	got, err := a.store.HAEAutomations().List(ctx, a.alice.ID)
	require.NoError(t, err)
	require.Equal(t, []string{"auto-1"}, haeAutomationIDs(got))
}
