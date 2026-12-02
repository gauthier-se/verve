package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/ingest/healthautoexport"
	"github.com/gauthier-se/verve/internal/ingest/native"
	"github.com/gauthier-se/verve/internal/store"
)

// ingestPath is the path of the native pushes.
const ingestPath = "/api/v1/ingest"

// ingestTestMaxBody is the largest body that the server of the ingest tests accepts.
const ingestTestMaxBody = 256

// ingestPayload is a payload of the native format, which the request never parses.
const ingestPayload = `{"format":"verve.ingest.v1","client":{"name":"Verve for iOS","version":"1.0.0"},"samples":[]}`

// ingestTest is a server whose inbox is a temporary directory, with the user alice.
type ingestTest struct {
	authTest

	inboxDir    string
	alice       store.User
	aliceCookie string
}

// newIngestTest returns an ingestTest on a fresh store, at authTestNow.
func newIngestTest(t *testing.T) ingestTest {
	t.Helper()

	it := ingestTest{authTest: newAuthTest(t), inboxDir: t.TempDir()}
	it.alice = it.mustCreateUser(t, "alice", store.RoleMember)
	it.aliceCookie = "verve_session=" + it.mustCreateSession(t, it.alice)

	return it
}

// handler returns the handler of the server, which writes the bodies with inbox.
func (it ingestTest) handler(t *testing.T, inbox Inbox) http.Handler {
	t.Helper()

	deps := it.deps(t, "")
	deps.Inbox = inbox
	deps.MaxIngestBody = ingestTestMaxBody

	return NewHandler(deps)
}

// inbox returns the real inbox of the temporary directory.
func (it ingestTest) inbox() *ingest.Inbox {
	return ingest.NewInbox(it.inboxDir, it.clock)
}

// inboxFiles returns the names of the files of the inbox.
func (it ingestTest) inboxFiles(t *testing.T) []string {
	t.Helper()

	entries, err := os.ReadDir(it.inboxDir)
	require.NoError(t, err)

	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		names = append(names, entry.Name())
	}

	return names
}

// requireNothingQueued requires that alice has no import and that no job is queued.
func (it ingestTest) requireNothingQueued(t *testing.T) {
	t.Helper()

	imports, err := it.store.Imports().List(t.Context(), it.alice.ID, store.ImportsFilter{}, store.PageRequest{Limit: 10})
	require.NoError(t, err)
	require.Empty(t, imports)

	_, _, err = it.store.Jobs().Claim(t.Context(), time.Minute)
	require.ErrorIs(t, err, store.ErrNotFound, "no job is queued")
}

// readCounter counts the bytes read from r.
type readCounter struct {
	r    io.Reader
	read int
}

func (c *readCounter) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.read += n

	return n, err
}

// pushRequest returns the request of a push of body, with the session cookie when cookie is not
// empty, as the web app sends it, and with the token in Authorization: Bearer when token is not
// empty.
func pushRequest(t *testing.T, body io.Reader, cookie, token string) *http.Request {
	t.Helper()

	return postRequest(t, ingestPath, body, cookie, token)
}

// postRequest returns the request of a push of body to path, as pushRequest does.
func postRequest(t *testing.T, path string, body io.Reader, cookie, token string) *http.Request {
	t.Helper()

	r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "http://example.com"+path, body)
	r.Header.Set("Content-Type", "application/json")

	if cookie != "" {
		r.Header.Set("Cookie", cookie)
		r.Header.Set("Verve-Csrf", "1")
		r.Header.Set("Origin", "http://example.com")
	}

	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}

	return r
}

// push serves the push of body on h, and returns the response.
func push(t *testing.T, h http.Handler, body io.Reader, cookie, token string) *httptest.ResponseRecorder {
	t.Helper()

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, pushRequest(t, body, cookie, token))

	return rec
}

// pushedImport is the import of a push response, as the tests read it.
type pushedImport struct {
	ID        int64             `json:"id"`
	Origin    string            `json:"origin"`
	Status    string            `json:"status"`
	Client    map[string]string `json:"client"`
	TokenName string            `json:"tokenName"`
	CreatedAt time.Time         `json:"createdAt"`
	StartedAt *time.Time        `json:"startedAt"`
	Report    struct {
		Total    map[string]int64            `json:"total"`
		Types    map[string]map[string]int64 `json:"types"`
		Workouts map[string]int64            `json:"workouts"`
		Errors   []string                    `json:"errors"`
	} `json:"report"`
}

// mustPush pushes body on h, requires 202 and returns the import of the response with the stored
// import.
func (it ingestTest) mustPush(t *testing.T, h http.Handler, body, cookie, token string) (pushedImport, store.Import) {
	t.Helper()

	rec := push(t, h, strings.NewReader(body), cookie, token)
	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())

	var got pushedImport
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))

	stored, err := it.store.Imports().Get(t.Context(), it.alice.ID, got.ID)
	require.NoError(t, err)

	return got, stored
}

// requireQueuedJob requires that the job of imp is the queued job of kind of alice, with the serial
// key of her imports.
func (it ingestTest) requireQueuedJob(t *testing.T, imp store.Import, kind string) {
	t.Helper()

	job, _, err := it.store.Jobs().Claim(t.Context(), time.Minute)
	require.NoError(t, err)
	require.Equal(t, kind, job.Kind)
	require.Equal(t, it.alice.ID, job.UserID)
	require.Equal(t, fmt.Sprintf("import:%d", it.alice.ID), job.SerialKey)
	require.JSONEq(t, fmt.Sprintf(`{"importId": %d}`, imp.ID), string(job.Payload))
}

// Given a session, when it posts a payload to POST /api/v1/ingest, then the body is written whole to
// the inbox, the queued import of origin native and its job import.native are created, and the
// server answers 202 with the import.
func TestIngest_SessionPush_StoresTheBodyAndQueuesTheImport(t *testing.T) {
	t.Parallel()

	it := newIngestTest(t)
	h := it.handler(t, it.inbox())

	got, stored := it.mustPush(t, h, ingestPayload, it.aliceCookie, "")
	require.Positive(t, got.ID)
	require.Equal(t, "native", got.Origin)
	require.Equal(t, "queued", got.Status)
	require.Equal(t, authTestNow, got.CreatedAt)
	require.Nil(t, got.StartedAt)
	require.Nil(t, got.Client, "the request never parses the body")
	require.Empty(t, got.TokenName)
	require.Equal(t, map[string]int64{
		"received": 0, "inserted": 0, "updated": 0, "duplicates": 0, "blocked": 0, "invalid": 0,
		"unsupported": 0, "suspicious": 0, "warnings": 0, "deleted": 0, "notFound": 0,
	}, got.Report.Total)
	require.Empty(t, got.Report.Errors)

	require.Equal(t, store.OriginNative, stored.Origin)
	require.Equal(t, store.ImportQueued, stored.Status)
	require.Zero(t, stored.TokenID)
	require.Equal(t, []string{stored.InboxFile}, it.inboxFiles(t))

	body, err := os.ReadFile(filepath.Join(it.inboxDir, stored.InboxFile))
	require.NoError(t, err)
	require.JSONEq(t, ingestPayload, string(body))
	require.Len(t, body, len(ingestPayload), "the body is stored as received")

	it.requireQueuedJob(t, stored, native.KindImport)
}

// Given a token with the ingest scope, when it posts a payload, then the import records the token,
// the response names it, and the body of exactly VERVE_MAX_INGEST_BODY bytes is accepted.
func TestIngest_TokenPush_RecordsTheToken(t *testing.T) {
	t.Parallel()

	it := newIngestTest(t)
	h := it.handler(t, it.inbox())
	token, record := it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeIngest)

	body := ingestPayload + strings.Repeat(" ", ingestTestMaxBody-len(ingestPayload))

	got, stored := it.mustPush(t, h, body, "", token)
	require.Equal(t, "sync", got.TokenName)
	require.Equal(t, record.ID, stored.TokenID)
	require.Equal(t, []string{stored.InboxFile}, it.inboxFiles(t))

	it.requireQueuedJob(t, stored, native.KindImport)
}

// Given a body larger than VERVE_MAX_INGEST_BODY, whether it declares its length or not, then the
// server answers 413 and leaves no file, no import and no job.
func TestIngest_BodyTooLarge_Answers413AndLeavesNoFile(t *testing.T) {
	t.Parallel()

	for _, declared := range []bool{true, false} {
		t.Run(fmt.Sprintf("length declared %t", declared), func(t *testing.T) {
			t.Parallel()

			it := newIngestTest(t)
			h := it.handler(t, it.inbox())
			token, _ := it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeIngest)

			r := pushRequest(t, strings.NewReader(ingestPayload+strings.Repeat(" ", ingestTestMaxBody)), "", token)
			if !declared {
				r.ContentLength = -1
			}

			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, r)

			status, code := problemCode(t, rec)
			require.Equal(t, http.StatusRequestEntityTooLarge, status)
			require.Equal(t, "bad_request", code)
			require.Empty(t, it.inboxFiles(t))
			it.requireNothingQueued(t)
		})
	}
}

// Given a token without the ingest scope, then the server answers 403 scope_missing before it
// reads the body, and given no authentication, such as the web app without a session or an unknown
// token, then it answers 401 before it reads the body.
func TestIngest_WithoutTheIngestScope_RefusesBeforeReadingTheBody(t *testing.T) {
	t.Parallel()

	it := newIngestTest(t)
	h := it.handler(t, it.inbox())
	readToken, _ := it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeRead)

	tests := []struct {
		name   string
		cookie string
		token  string
		status int
		code   string
	}{
		{name: "token without the ingest scope", token: readToken, status: http.StatusForbidden, code: "scope_missing"},
		{name: "no session", cookie: "theme=dark", status: http.StatusUnauthorized, code: "unauthorized"},
		{name: "unknown token", token: "vrv_" + strings.Repeat("A", 43), status: http.StatusUnauthorized, code: "unauthorized"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			body := &readCounter{r: strings.NewReader(ingestPayload)}

			rec := push(t, h, body, tt.cookie, tt.token)

			status, code := problemCode(t, rec)
			require.Equal(t, tt.status, status)
			require.Equal(t, tt.code, code)
			require.Zero(t, body.read, "the body is never read")
			require.Empty(t, it.inboxFiles(t))
			it.requireNothingQueued(t)
		})
	}
}

// fullInbox is an inbox whose disk is full.
type fullInbox struct{}

func (fullInbox) Write(context.Context, io.Reader) (string, error) {
	return "", fmt.Errorf("write inbox file: %w", syscall.ENOSPC)
}

func (fullInbox) Remove(context.Context, string) error {
	return errors.New("no file to remove")
}

// Given a disk full while the body is written, then the server answers 507 and creates no import
// and no job, so that the client retries later.
func TestIngest_DiskFull_Answers507(t *testing.T) {
	t.Parallel()

	it := newIngestTest(t)
	h := it.handler(t, fullInbox{})
	token, _ := it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeIngest)

	rec := push(t, h, strings.NewReader(ingestPayload), "", token)

	status, code := problemCode(t, rec)
	require.Equal(t, http.StatusInsufficientStorage, status)
	require.Equal(t, "internal", code)
	it.requireNothingQueued(t)
}

// Given a push whose import cannot be created, then the server answers 500 and removes the file it
// wrote, so that no file waits for an import that will never come.
func TestIngest_ImportNotCreated_RemovesTheFile(t *testing.T) {
	t.Parallel()

	it := newIngestTest(t)
	token, _ := it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeIngest)

	// The user is deleted once the token authenticated the request, so that the import of the push
	// cannot be created.
	h := it.handler(t, &failAfterWrite{inbox: it.inbox(), fail: func() {
		require.NoError(t, it.store.Users().Delete(context.Background(), it.alice.ID))
	}})

	rec := push(t, h, strings.NewReader(ingestPayload), "", token)
	require.Equal(t, http.StatusInternalServerError, rec.Code, rec.Body.String())
	require.Empty(t, it.inboxFiles(t))
}

// failAfterWrite is an inbox that calls fail once it wrote a body.
type failAfterWrite struct {
	inbox *ingest.Inbox
	fail  func()
}

func (f *failAfterWrite) Write(ctx context.Context, body io.Reader) (string, error) {
	name, err := f.inbox.Write(ctx, body)
	if err == nil {
		f.fail()
	}

	return name, err
}

func (f *failAfterWrite) Remove(ctx context.Context, name string) error {
	return f.inbox.Remove(ctx, name)
}

// fullStore is a store whose transactions fail as on a full disk.
type fullStore struct {
	store.Store
}

func (fullStore) WithTx(context.Context, func(context.Context, store.Repositories) error) error {
	return fmt.Errorf("commit transaction: %w", store.ErrFull)
}

// Given a disk that fills up in the transaction that creates the import, then the server answers
// 507 and removes the file it wrote, so that the client retries later.
func TestIngest_DiskFullInTheTransaction_Answers507AndLeavesNoFile(t *testing.T) {
	t.Parallel()

	it := newIngestTest(t)
	token, _ := it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeIngest)

	deps := it.deps(t, "")
	deps.Store = fullStore{Store: it.store}
	deps.Inbox = it.inbox()
	deps.MaxIngestBody = ingestTestMaxBody

	rec := push(t, NewHandler(deps), strings.NewReader(ingestPayload), "", token)

	status, code := problemCode(t, rec)
	require.Equal(t, http.StatusInsufficientStorage, status)
	require.Equal(t, "internal", code)
	require.Empty(t, it.inboxFiles(t))
	it.requireNothingQueued(t)
}

// haePath is the path of the Health Auto Export pushes.
const haePath = "/api/v1/ingest/health-auto-export"

// haePayload is a payload of Health Auto Export, which the request never parses.
const haePayload = `{"data":{"metrics":[],"stateOfMind":[]}}`

// haeRequest returns the request of a Health Auto Export push of body, as pushRequest does, with the
// headers of the app in headers.
func haeRequest(t *testing.T, body io.Reader, cookie, token string, headers map[string]string) *http.Request {
	t.Helper()

	r := postRequest(t, haePath, body, cookie, token)

	for name, value := range headers {
		r.Header.Set(name, value)
	}

	return r
}

// haePush serves the Health Auto Export push of body on h, and returns the response.
func haePush(t *testing.T, h http.Handler, body io.Reader, cookie, token string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, haeRequest(t, body, cookie, token, headers))

	return rec
}

// mustHAEPush pushes body on h as Health Auto Export, requires 202 and returns the import of the
// response with the stored import.
func (it ingestTest) mustHAEPush(t *testing.T, h http.Handler, body, cookie, token string, headers map[string]string) (pushedImport, store.Import) {
	t.Helper()

	rec := haePush(t, h, strings.NewReader(body), cookie, token, headers)
	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())

	var got pushedImport
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))

	stored, err := it.store.Imports().Get(t.Context(), it.alice.ID, got.ID)
	require.NoError(t, err)

	return got, stored
}

// Given a session or a token with the ingest scope, when it posts a JSON body to POST
// /api/v1/ingest/health-auto-export, then the body is written whole to the inbox, and the server
// answers 202 with the queued import of origin hae, whose job import.hae has the serial key
// import:<user id>.
func TestIngestHAE_SessionOrToken_StoresTheBodyAndQueuesTheImport(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name      string
		withToken bool
	}{
		{name: "session"},
		{name: "token with the ingest scope", withToken: true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			it := newIngestTest(t)
			h := it.handler(t, it.inbox())

			cookie, token, tokenName, tokenID := it.aliceCookie, "", "", int64(0)

			if tt.withToken {
				var record store.APIToken

				token, record = it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeIngest)
				cookie, tokenName, tokenID = "", record.Name, record.ID
			}

			got, stored := it.mustHAEPush(t, h, haePayload, cookie, token, nil)
			require.Positive(t, got.ID)
			require.Equal(t, "hae", got.Origin)
			require.Equal(t, "queued", got.Status)
			require.Equal(t, authTestNow, got.CreatedAt)
			require.Nil(t, got.StartedAt)
			require.Equal(t, tokenName, got.TokenName)

			require.Equal(t, store.OriginHAE, stored.Origin)
			require.Equal(t, store.ImportQueued, stored.Status)
			require.Equal(t, tokenID, stored.TokenID)
			require.Equal(t, []string{stored.InboxFile}, it.inboxFiles(t))

			body, err := os.ReadFile(filepath.Join(it.inboxDir, stored.InboxFile))
			require.NoError(t, err)
			require.JSONEq(t, haePayload, string(body))
			require.True(t, bytes.Equal([]byte(haePayload), body), "the body is stored byte for byte as received")

			it.requireQueuedJob(t, stored, healthautoexport.KindImport)
			require.Equal(t, "import.hae", healthautoexport.KindImport)
		})
	}
}

// Given a token without the ingest scope, or no authentication, then the server answers as the
// native push does, 403 or 401, before it reads the body, and leaves no inbox file and no import.
func TestIngestHAE_WithoutTheIngestScope_RefusesBeforeReadingTheBody(t *testing.T) {
	t.Parallel()

	it := newIngestTest(t)
	h := it.handler(t, it.inbox())
	readToken, _ := it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeRead)

	tests := []struct {
		name   string
		cookie string
		token  string
		status int
		code   string
	}{
		{name: "token without the ingest scope", token: readToken, status: http.StatusForbidden, code: "scope_missing"},
		{name: "no session", cookie: "theme=dark", status: http.StatusUnauthorized, code: "unauthorized"},
		// Without a bearer token nor the header of the web app, the CSRF check answers first, as for
		// the native push.
		{name: "no credentials", status: http.StatusForbidden, code: "csrf_failed"},
		{name: "unknown token", token: "vrv_" + strings.Repeat("A", 43), status: http.StatusUnauthorized, code: "unauthorized"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			body := &readCounter{r: strings.NewReader(haePayload)}

			nativeStatus, nativeCode := problemCode(t, push(t, h, strings.NewReader(ingestPayload), tt.cookie, tt.token))
			require.Equal(t, tt.status, nativeStatus, "the native push answers the same")
			require.Equal(t, tt.code, nativeCode, "the native push answers the same")

			rec := haePush(t, h, body, tt.cookie, tt.token, nil)

			status, code := problemCode(t, rec)
			require.Equal(t, tt.status, status)
			require.Equal(t, tt.code, code)
			require.Zero(t, body.read, "the body is never read")
			require.Empty(t, it.inboxFiles(t))
			it.requireNothingQueued(t)
		})
	}
}

// Given a Content-Type other than application/json, or no Content-Type, then the server answers 415
// with the code unsupported_media_type before it reads the body, and leaves no inbox file and no
// import. Parameters such as charset, and the case of the media type, are left aside.
func TestIngestHAE_ContentTypeOtherThanJSON_Answers415BeforeReadingTheBody(t *testing.T) {
	t.Parallel()

	it := newIngestTest(t)
	h := it.handler(t, it.inbox())
	token, _ := it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeIngest)

	for _, contentType := range []string{"", "text/csv", "text/csv; charset=utf-8", "application/xml", "text/plain", "application/jsonx", "application/json;;"} {
		t.Run("refused "+contentType, func(t *testing.T) {
			body := &readCounter{r: strings.NewReader(haePayload)}

			r := haeRequest(t, body, "", token, nil)
			if contentType == "" {
				r.Header.Del("Content-Type")
			} else {
				r.Header.Set("Content-Type", contentType)
			}

			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, r)

			status, code := problemCode(t, rec)
			require.Equal(t, http.StatusUnsupportedMediaType, status)
			require.Equal(t, "unsupported_media_type", code)
			require.Zero(t, body.read, "the body is never read")
			require.Empty(t, it.inboxFiles(t))
			it.requireNothingQueued(t)
		})
	}

	for _, contentType := range []string{"application/json; charset=utf-8", "Application/JSON"} {
		t.Run("accepted "+contentType, func(t *testing.T) {
			it := newIngestTest(t)
			h := it.handler(t, it.inbox())
			token, _ := it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeIngest)

			_, stored := it.mustHAEPush(t, h, haePayload, "", token, map[string]string{"Content-Type": contentType})
			require.Equal(t, []string{stored.InboxFile}, it.inboxFiles(t))
		})
	}
}

// Given a body larger than VERVE_MAX_INGEST_BODY, then the server answers 413, and given a full
// disk, 507, as the native push does, and leaves no inbox file and no import.
func TestIngestHAE_BodyTooLargeOrDiskFull_AnswersAsTheNativePush(t *testing.T) {
	t.Parallel()

	t.Run("body too large", func(t *testing.T) {
		t.Parallel()

		it := newIngestTest(t)
		h := it.handler(t, it.inbox())
		token, _ := it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeIngest)

		r := haeRequest(t, strings.NewReader(haePayload+strings.Repeat(" ", ingestTestMaxBody)), "", token, nil)
		r.ContentLength = -1

		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, r)

		status, code := problemCode(t, rec)
		require.Equal(t, http.StatusRequestEntityTooLarge, status)
		require.Equal(t, "bad_request", code)
		require.Empty(t, it.inboxFiles(t))
		it.requireNothingQueued(t)
	})

	t.Run("disk full", func(t *testing.T) {
		t.Parallel()

		it := newIngestTest(t)
		h := it.handler(t, fullInbox{})
		token, _ := it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeIngest)

		rec := haePush(t, h, strings.NewReader(haePayload), "", token, nil)

		status, code := problemCode(t, rec)
		require.Equal(t, http.StatusInsufficientStorage, status)
		require.Equal(t, "internal", code)
		it.requireNothingQueued(t)
	})
}

// Given the headers automation-id, automation-name, automation-aggregation, automation-period and
// session-id, then the client of the import holds their values as received, as soon as the request
// answers, before the job runs. A missing header leaves its field out, and a value longer than 128
// characters is cut to 128.
func TestIngestHAE_HeadersOfTheApp_BecomeTheClientOfTheImport(t *testing.T) {
	t.Parallel()

	long := strings.Repeat("é", 130)

	tests := []struct {
		name    string
		headers map[string]string
		want    map[string]string
	}{
		{
			name: "every header",
			headers: map[string]string{
				"automation-id":          "0F3C6A2E-1B4D-4E7F-9A08-2C5D7E9F1A3B",
				"automation-name":        "Verve metrics",
				"automation-aggregation": "Hours",
				"automation-period":      "Since Last Sync",
				"session-id":             "7A9B1C3D-5E6F-4071-8293-A4B5C6D7E8F9",
			},
			want: map[string]string{
				"name":           "Health Auto Export",
				"automationId":   "0F3C6A2E-1B4D-4E7F-9A08-2C5D7E9F1A3B",
				"automationName": "Verve metrics",
				"aggregation":    "Hours",
				"period":         "Since Last Sync",
				"sessionId":      "7A9B1C3D-5E6F-4071-8293-A4B5C6D7E8F9",
			},
		},
		{
			name:    "some headers",
			headers: map[string]string{"automation-name": "Verve workouts", "automation-aggregation": "Default"},
			want:    map[string]string{"name": "Health Auto Export", "automationName": "Verve workouts", "aggregation": "Default"},
		},
		{
			name: "no header",
			want: map[string]string{"name": "Health Auto Export"},
		},
		{
			name:    "values longer than 128 characters",
			headers: map[string]string{"automation-name": long, "session-id": strings.Repeat("a", 200)},
			want: map[string]string{
				"name":           "Health Auto Export",
				"automationName": strings.Repeat("é", 128),
				"sessionId":      strings.Repeat("a", 128),
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			it := newIngestTest(t)
			h := it.handler(t, it.inbox())
			token, _ := it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeIngest)

			got, stored := it.mustHAEPush(t, h, haePayload, "", token, tt.headers)
			require.Equal(t, tt.want, got.Client)
			require.Equal(t, tt.want, stored.Client)
			require.Equal(t, store.ImportQueued, stored.Status, "the client is set before the job runs")
		})
	}
}

// Given a push with an automation-id, then the transaction that creates its import creates the
// automation of the user, with the automation-name of the request and lastRequestAt at the time of
// the request. Given a later push of the same automation, then its name and lastRequestAt are
// replaced.
func TestIngestHAE_PushWithAutomationID_RecordsTheAutomation(t *testing.T) {
	t.Parallel()

	it := newIngestTest(t)
	h := it.handler(t, it.inbox())
	token, _ := it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeIngest)
	headers := map[string]string{"automation-id": "auto-1", "automation-name": "Verve metrics"}

	it.mustHAEPush(t, h, haePayload, "", token, headers)

	got, err := it.store.HAEAutomations().List(t.Context(), it.alice.ID)
	require.NoError(t, err)
	require.Equal(t, []store.HAEAutomation{{ID: "auto-1", Name: "Verve metrics", LastRequestAt: authTestNow}}, got)

	it.clock.Advance(time.Hour)
	headers["automation-name"] = "Renamed"
	it.mustHAEPush(t, h, haePayload, it.aliceCookie, "", headers)

	got, err = it.store.HAEAutomations().List(t.Context(), it.alice.ID)
	require.NoError(t, err)
	require.Equal(t, []store.HAEAutomation{{ID: "auto-1", Name: "Renamed", LastRequestAt: authTestNow.Add(time.Hour)}}, got)
}

// Given a push without automation-id, then no automation is created or changed, also with an
// automation-name. Given a push whose import is not created, then no automation is recorded.
func TestIngestHAE_PushWithoutAutomationID_RecordsNoAutomation(t *testing.T) {
	t.Parallel()

	it := newIngestTest(t)
	h := it.handler(t, it.inbox())
	token, _ := it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeIngest)

	it.mustHAEPush(t, h, haePayload, "", token, nil)
	it.mustHAEPush(t, h, haePayload, "", token, map[string]string{"automation-name": "Verve metrics"})

	got, err := it.store.HAEAutomations().List(t.Context(), it.alice.ID)
	require.NoError(t, err)
	require.Empty(t, got)

	// A push of the native format never records one, whatever its headers.
	rec := httptest.NewRecorder()
	r := pushRequest(t, strings.NewReader(ingestPayload), "", token)
	r.Header.Set("automation-id", "auto-1")
	h.ServeHTTP(rec, r)
	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())

	got, err = it.store.HAEAutomations().List(t.Context(), it.alice.ID)
	require.NoError(t, err)
	require.Empty(t, got)

	// Refused for its scope, a push records nothing.
	reader, _ := it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeRead)
	rec = haePush(t, h, strings.NewReader(haePayload), "", reader, map[string]string{"automation-id": "auto-1"})
	require.Equal(t, http.StatusForbidden, rec.Code)

	got, err = it.store.HAEAutomations().List(t.Context(), it.alice.ID)
	require.NoError(t, err)
	require.Empty(t, got)
}

// Given a forgotten automation, when it pushes again, then its row is created again. An id longer
// than 128 characters is cut, as the client of the import records it.
func TestIngestHAE_PushOfAForgottenAutomation_CreatesItsRowAgain(t *testing.T) {
	t.Parallel()

	it := newIngestTest(t)
	h := it.handler(t, it.inbox())
	token, _ := it.mustCreateToken(t, it.alice, time.Time{}, store.ScopeIngest)
	headers := map[string]string{"automation-id": "auto-1", "automation-name": "Verve metrics"}

	it.mustHAEPush(t, h, haePayload, "", token, headers)
	require.NoError(t, it.store.HAEAutomations().Delete(t.Context(), it.alice.ID, "auto-1"))

	it.clock.Advance(time.Hour)
	it.mustHAEPush(t, h, haePayload, "", token, headers)

	got, err := it.store.HAEAutomations().List(t.Context(), it.alice.ID)
	require.NoError(t, err)
	require.Equal(t, []store.HAEAutomation{{ID: "auto-1", Name: "Verve metrics", LastRequestAt: authTestNow.Add(time.Hour)}}, got)

	long := strings.Repeat("a", 200)
	it.mustHAEPush(t, h, haePayload, "", token, map[string]string{"automation-id": long})

	got, err = it.store.HAEAutomations().List(t.Context(), it.alice.ID)
	require.NoError(t, err)
	require.Contains(t, haeAutomationIDs(got), strings.Repeat("a", 128))
}

// haeAutomationIDs returns the ids of automations.
func haeAutomationIDs(automations []store.HAEAutomation) []string {
	ids := make([]string, 0, len(automations))
	for _, a := range automations {
		ids = append(ids, a.ID)
	}

	return ids
}
