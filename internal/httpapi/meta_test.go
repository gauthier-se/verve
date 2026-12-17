package httpapi

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"
)

// metaPath is the path of the operation that describes the server.
const metaPath = "/api/v1/meta"

// metaLanguage returns the defaultLanguage of GET /api/v1/meta on h, without a session.
func metaLanguage(t *testing.T, h http.Handler) string {
	t.Helper()

	rec := getWith(t, h, metaPath)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var meta struct {
		DefaultLanguage string `json:"defaultLanguage"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &meta))

	return meta.DefaultLanguage
}

// Given GET /api/v1/meta without a session, then it answers defaultLanguage: the admin value, applied
// without restart, or en without one.
func TestMeta_AnswersTheDefaultLanguageOfTheInstance(t *testing.T) {
	t.Parallel()

	s := newAdminSettingsTest(t)
	h := s.handlerFor(t, nil, "")

	require.Equal(t, "en", metaLanguage(t, h))

	require.Equal(t, http.StatusOK, patchSettings(t, h, `{"default_language": "fr"}`, s.rootCookie).Code)
	require.Equal(t, "fr", metaLanguage(t, h))

	require.Equal(t, http.StatusOK, patchSettings(t, h, `{"default_language": null}`, s.rootCookie).Code)
	require.Equal(t, "en", metaLanguage(t, h))
}
