package httpapi

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/config"
	"github.com/gauthier-se/verve/internal/store"
)

// adminStatusPath is the path of the operation that reads the status of the instance.
const adminStatusPath = "/api/v1/admin/status"

// adminStatusTest is an authTest with the session cookies of a member alice and an admin root.
type adminStatusTest struct {
	authTest

	aliceCookie, rootCookie string
}

// newAdminStatusTest returns an adminStatusTest on a fresh store.
func newAdminStatusTest(t *testing.T) adminStatusTest {
	t.Helper()

	s := adminStatusTest{authTest: newAuthTest(t)}
	s.aliceCookie = "verve_session=" + s.mustCreateSession(t, s.mustCreateUser(t, "alice", store.RoleMember))
	s.rootCookie = "verve_session=" + s.mustCreateSession(t, s.mustCreateUser(t, "root", store.RoleAdmin))

	return s
}

// handlerFor returns the handler of a server started with the configuration that environ loads.
func (s adminStatusTest) handlerFor(t *testing.T, environ map[string]string) http.Handler {
	t.Helper()

	cfg, err := config.Load(config.LoadOptions{Env: environ})
	require.NoError(t, err)

	deps := s.deps(t, "")
	deps.Warnings = cfg.Warnings()

	return NewHandler(deps)
}

// Given an admin session, when it calls GET /api/v1/admin/status, then it gets the code of each
// configuration warning, without its message: public_url_missing without VERVE_PUBLIC_URL, and an
// empty list with it.
func TestAdminStatus_AnswersTheCodesOfTheConfigurationWarnings(t *testing.T) {
	t.Parallel()

	for _, tt := range []struct {
		name    string
		environ map[string]string
		want    string
	}{
		{name: "without public URL", want: `{"warnings":[{"code":"public_url_missing"}]}`},
		{
			name:    "with public URL",
			environ: map[string]string{"VERVE_PUBLIC_URL": "https://verve.example.com"},
			want:    `{"warnings":[]}`,
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			s := newAdminStatusTest(t)

			rec := getWith(t, s.handlerFor(t, tt.environ), adminStatusPath, s.rootCookie)

			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			require.Equal(t, "application/json", rec.Header().Get("Content-Type"))
			require.JSONEq(t, tt.want, rec.Body.String())
		})
	}
}

// Given a member session, then 403 forbidden. Given no session, then 401 unauthorized.
func TestAdminStatus_MemberIsForbiddenAndNoSessionIsUnauthorized(t *testing.T) {
	t.Parallel()

	s := newAdminStatusTest(t)
	handler := s.handlerFor(t, nil)

	rec := getWith(t, handler, adminStatusPath, s.aliceCookie)
	require.Equal(t, http.StatusForbidden, rec.Code)
	require.Equal(t, "application/problem+json", rec.Header().Get("Content-Type"))
	require.JSONEq(t, `{"type":"about:blank","title":"Forbidden","status":403,"code":"forbidden"}`, rec.Body.String())

	rec = getWith(t, handler, adminStatusPath)
	require.Equal(t, http.StatusUnauthorized, rec.Code)
	require.JSONEq(t, unauthorizedBody, rec.Body.String())
}
