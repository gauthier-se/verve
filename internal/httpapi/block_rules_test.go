package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/store"
)

// blockRulesPath is the path of the block rules.
const blockRulesPath = "/api/v1/block-rules"

// aliceWatch is the source of the records that alice imports: the Apple Watch of her samples.
var aliceWatch = store.SourceInfo{Name: "Apple Watch", DeviceModel: "Watch"}

// blockRulesTest is a dataDeleteTest with a pipeline that imports the records of alice.
type blockRulesTest struct {
	dataDeleteTest

	pipeline *ingest.Pipeline
}

func newBlockRulesTest(t *testing.T) blockRulesTest {
	t.Helper()

	shipped, err := catalog.Shipped()
	require.NoError(t, err)

	b := blockRulesTest{dataDeleteTest: newDataDeleteTest(t)}
	b.pipeline = ingest.NewPipeline(ingest.Config{Store: b.store, Catalog: shipped})

	return b
}

// weighIn returns a weigh-in of value kilograms of the Apple Watch of alice at start.
func weighIn(start time.Time, value float64) ingest.Record {
	return ingest.Record{Quantity: &ingest.QuantitySample{
		Type: "HKQuantityTypeIdentifierBodyMass", Start: rfc3339(start), End: rfc3339(start), Value: value, Unit: "kg",
		Source: aliceWatch,
	}}
}

// heartRate returns a heart rate of value beats per minute of the Apple Watch of alice at start.
func heartRate(start time.Time, value float64) ingest.Record {
	return ingest.Record{Quantity: &ingest.QuantitySample{
		Type: "HKQuantityTypeIdentifierHeartRate", Start: rfc3339(start), End: rfc3339(start), Value: value,
		Unit: "count/min", Source: aliceWatch,
	}}
}

// mustImport imports records for alice through the pipeline, as an import of her, and returns its
// report.
func (b blockRulesTest) mustImport(t *testing.T, records ...ingest.Record) store.ImportReport {
	t.Helper()

	ctx := t.Context()

	imp, err := b.store.Imports().Create(ctx, store.NewImport{UserID: b.alice.ID, Origin: store.OriginNative})
	require.NoError(t, err)

	_, err = b.store.Imports().SetStatus(ctx, b.alice.ID, imp.ID, store.ImportRunning)
	require.NoError(t, err)

	require.NoError(t, b.pipeline.Run(ctx, b.alice.ID, imp.ID, func(yield func(ingest.Record, error) bool) {
		for i, r := range records {
			r.Position = int64(i)
			if !yield(r, nil) {
				return
			}
		}
	}))

	imp, err = b.store.Imports().Get(ctx, b.alice.ID, imp.ID)
	require.NoError(t, err)

	return imp.Report
}

// storedRules returns the block rules of user, newest first.
func (b blockRulesTest) storedRules(t *testing.T, user store.User) []store.BlockRule {
	t.Helper()

	rules, err := b.store.BlockRules().List(t.Context(), user.ID, store.PageRequest{Limit: 100})
	require.NoError(t, err)

	return rules
}

// get reads path with the session of alice, as the web app does.
func (b blockRulesTest) get(t *testing.T, path string) *httptest.ResponseRecorder {
	t.Helper()

	return accountRequest(t, b.handler, http.MethodGet, path, "", b.aliceCookie)
}

// createdID returns the id of the rule of the body of rec, a created rule.
func createdID(t *testing.T, rec *httptest.ResponseRecorder) int64 {
	t.Helper()

	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())

	var rule struct {
		ID int64 `json:"id"`
	}

	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &rule))

	return rule.ID
}

// listedPage is a page of rules as the tests read it.
type listedPage struct {
	Items      []json.RawMessage `json:"items"`
	NextCursor string            `json:"nextCursor"`
}

// mustListRules reads the rules at path, a list of the rules, with the session of alice.
func (b blockRulesTest) mustListRules(t *testing.T, path string) listedPage {
	t.Helper()

	rec := b.get(t, path)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var page listedPage
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &page))

	return page
}

// requireRules checks that items are the rules of want, JSON objects, in order.
func requireRules(t *testing.T, want []string, items []json.RawMessage) {
	t.Helper()

	require.Len(t, items, len(want))

	for i := range want {
		require.JSONEq(t, want[i], string(items[i]), "rule %d", i)
	}
}

// Given a session, when POST /api/v1/block-rules sends a type, then it answers 201 with the rule, of
// level type and origin manual, nothing blocked yet, and deletes nothing. The next import stores no
// sample of that type, each counted as blocked in its report and in the blocked count of the rule,
// and stores the samples of another type.
func TestCreateBlockRule_TypeRuleBlocksTheNextImport(t *testing.T) {
	t.Parallel()

	b := newBlockRulesTest(t)

	rec := b.post(t, blockRulesPath, `{"type":"body_mass"}`)
	id := createdID(t, rec)
	rule := `{"id":%d,"level":"type","type":"body_mass","origin":"manual","blocked":%d,"createdAt":"2026-11-04T08:00:00Z"}`
	require.JSONEq(t, fmt.Sprintf(rule, id, 0), rec.Body.String())

	require.Equal(t, b.aliceWeights, b.weightIDs(t, b.alice), "nothing is deleted")
	require.Empty(t, b.deletionJobs(t))

	report := b.mustImport(t,
		weighIn(deleteHour.Add(5*time.Hour), 72.5), weighIn(deleteHour.Add(6*time.Hour), 72.4), heartRate(deleteHour, 61))
	require.Equal(t, int64(2), report.Total.Blocked)
	require.Equal(t, int64(1), report.Total.Inserted)
	require.Equal(t, int64(2), report.Types["body_mass"].Blocked)
	require.Equal(t, b.aliceWeights, b.weightIDs(t, b.alice))

	requireRules(t, []string{fmt.Sprintf(rule, id, 2)}, b.mustListRules(t, blockRulesPath).Items)
}

// Given a source, or a source and a type, or a type, with or without a time range, then the rule
// has the level source, sourceAndType or type, its source with its display name, its type, and its
// bounds in UTC at the millisecond, each left out when unbounded. The list gives each rule as its
// creation answered it.
func TestCreateBlockRule_LevelAndFieldsFollowTheScope(t *testing.T) {
	t.Parallel()

	b := newBlockRulesTest(t)
	source := fmt.Sprintf(`"source":{"id":%d,"displayName":"Apple Watch"}`, b.aliceSource.ID)

	created := []string{}

	for _, tc := range []struct {
		name string
		body string
		want string
	}{
		{
			name: "Source",
			body: fmt.Sprintf(`{"sourceId":%d}`, b.aliceSource.ID),
			want: `{"id":%d,"level":"source",` + source + `,"origin":"manual","blocked":0,"createdAt":"2026-11-04T08:00:00Z"}`,
		},
		{
			name: "SourceAndTypeInARange",
			body: fmt.Sprintf(`{"sourceId":%d,"type":"body_mass","from":"2019-01-01T01:00:00+01:00","to":"2022-01-01T00:00:00.123456Z"}`,
				b.aliceSource.ID),
			want: `{"id":%d,"level":"sourceAndType",` + source + `,"type":"body_mass","from":"2019-01-01T00:00:00Z",` +
				`"to":"2022-01-01T00:00:00.123Z","origin":"manual","blocked":0,"createdAt":"2026-11-04T08:00:00Z"}`,
		},
		{
			name: "TypeFrom",
			body: `{"type":"heart_rate","from":"2019-01-01T00:00:00Z","deleteExisting":false}`,
			want: `{"id":%d,"level":"type","type":"heart_rate","from":"2019-01-01T00:00:00Z","origin":"manual","blocked":0,` +
				`"createdAt":"2026-11-04T08:00:00Z"}`,
		},
		{
			name: "SourceTo",
			body: fmt.Sprintf(`{"sourceId":%d,"to":"2022-01-01T00:00:00Z"}`, b.aliceSource.ID),
			want: `{"id":%d,"level":"source",` + source + `,"to":"2022-01-01T00:00:00Z","origin":"manual","blocked":0,` +
				`"createdAt":"2026-11-04T08:00:00Z"}`,
		},
	} {
		rec := b.post(t, blockRulesPath, tc.body)
		want := fmt.Sprintf(tc.want, createdID(t, rec))
		require.JSONEq(t, want, rec.Body.String(), tc.name)

		created = append([]string{want}, created...)
	}

	requireRules(t, created, b.mustListRules(t, blockRulesPath).Items)
	require.Equal(t, b.aliceWeights, b.weightIDs(t, b.alice), "nothing is deleted")
	require.Empty(t, b.deletionJobs(t))
}

// Given a rule equal to one that the user already has, created by POST /api/v1/block-rules or by a
// deletion, its bounds written in another zone or at a finer precision included, then it answers
// 409 block_rule_exists. Given a scope that POST /api/v1/data/delete refuses, then it answers the
// same error, and a body larger than 4 KiB answers 413. Nothing changes then, deleteExisting
// included.
func TestCreateBlockRule_RefusesAnEqualRuleAndAnInvalidScope(t *testing.T) {
	t.Parallel()

	b := newBlockRulesTest(t)

	old := b.mustResolveNamedSource(t, b.alice, "Ancienne montre", store.SourceWatch)
	merging := b.mustResolveNamedSource(t, b.alice, "Montre de prêt", store.SourceWatch)
	require.NoError(t, b.store.Sources().StartMerge(t.Context(), b.alice.ID, merging.ID, []int64{old.ID}))

	createdID(t, b.post(t, blockRulesPath, `{"type":"body_mass","from":"2019-01-01T00:00:00Z"}`))

	rec := b.post(t, dataDeletePath, fmt.Sprintf(`{"sourceId":%d,"type":"heart_rate"}`, b.aliceSource.ID))
	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())

	before := b.state(t)

	for _, tc := range []struct {
		name   string
		body   string
		status int
		code   string
	}{
		{"EqualRule", `{"type":"body_mass","from":"2019-01-01T00:00:00Z"}`, http.StatusConflict, "block_rule_exists"},
		{"EqualRuleInAnotherZone", `{"type":"body_mass","from":"2019-01-01T01:00:00.0004+01:00","deleteExisting":true}`, http.StatusConflict, "block_rule_exists"},
		{"EqualToTheRuleOfADeletion", fmt.Sprintf(`{"sourceId":%d,"type":"heart_rate"}`, b.aliceSource.ID), http.StatusConflict, "block_rule_exists"},
		{"Empty", `{}`, http.StatusUnprocessableEntity, "validation_failed"},
		{"RangeWithoutSourceAndType", fmt.Sprintf(`{"from":%q,"to":%q}`, rfc3339(deleteHour), rfc3339(deleteHour.Add(time.Hour))), http.StatusUnprocessableEntity, "validation_failed"},
		{"ToEqualToFrom", fmt.Sprintf(`{"type":"body_mass","from":%q,"to":%q}`, rfc3339(deleteHour), rfc3339(deleteHour)), http.StatusUnprocessableEntity, "validation_failed"},
		{"ToEqualToFromAtTheMillisecond", `{"type":"body_mass","from":"2026-11-10T07:00:00.0001Z","to":"2026-11-10T07:00:00.0009Z"}`, http.StatusUnprocessableEntity, "validation_failed"},
		{"ToBeforeFrom", fmt.Sprintf(`{"sourceId":%d,"from":%q,"to":%q,"deleteExisting":true}`, b.aliceSource.ID, rfc3339(deleteHour), rfc3339(deleteHour.Add(-time.Hour))), http.StatusUnprocessableEntity, "validation_failed"},
		{"UnknownType", `{"type":"no_such_type"}`, http.StatusNotFound, "not_found"},
		{"SourceOfAnotherUser", fmt.Sprintf(`{"sourceId":%d}`, b.bobSource.ID), http.StatusNotFound, "not_found"},
		{"UnknownSource", fmt.Sprintf(`{"sourceId":%d,"type":"body_mass"}`, b.bobSource.ID+1000), http.StatusNotFound, "not_found"},
		{"MergedSource", fmt.Sprintf(`{"sourceId":%d,"deleteExisting":true}`, old.ID), http.StatusConflict, "merge_in_progress"},
		{"MergeTarget", fmt.Sprintf(`{"sourceId":%d,"type":"body_mass"}`, merging.ID), http.StatusConflict, "merge_in_progress"},
		{"TooLarge", `{"type":"body_mass"` + strings.Repeat(" ", 4096) + `}`, http.StatusRequestEntityTooLarge, "bad_request"},
	} {
		status, code := problemCode(t, b.post(t, blockRulesPath, tc.body))
		require.Equal(t, tc.status, status, tc.name)
		require.Equal(t, tc.code, code, tc.name)
	}

	require.Equal(t, before, b.state(t))
}

// Given rules of alice created at different times, by POST /api/v1/block-rules and by deletions, and
// a rule of bob, then GET /api/v1/block-rules lists the rules of alice newest first, by page of
// limit with the cursor of the next page. Each has its level, its source with its display name but
// a type rule, its type for the type and source and type levels, its range left out when unbounded,
// its origin, its blocked count and its creation time, and a record rule its record: its kind, start
// and end, the type of a sample or the activity of a workout, and the value of a quantity sample.
// Bob only sees his rule, and a cursor that the API did not produce answers 422.
func TestListBlockRules_ListsTheRulesOfTheUserNewestFirst(t *testing.T) {
	t.Parallel()

	b := newBlockRulesTest(t)

	createdID(t, b.post(t, blockRulesPath, fmt.Sprintf(`{"sourceId":%d,"type":"body_mass","from":"2019-01-01T00:00:00Z"}`, b.aliceSource.ID)))

	b.clock.Advance(time.Minute)

	rec := b.post(t, dataDeletePath, fmt.Sprintf(`{"sampleIds":%s,"workoutIds":%s}`, jsonIDs(b.aliceWeights[0]), jsonIDs(b.aliceRun.ID)))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	b.clock.Advance(time.Minute)

	sleep := b.mustTypeByKey(t, "sleep_analysis")
	_, err := b.store.BlockRules().Create(t.Context(), store.BlockRule{
		UserID: b.alice.ID, Level: store.BlockRecord, SourceID: b.aliceSource.ID, TypeID: sleep.ID, Origin: store.BlockDeletion,
		Record: &store.BlockedRecord{
			Kind: store.RecordSample, NaturalKey: []byte("night"), Start: deleteHour.Add(-8 * time.Hour), End: deleteHour,
			Category: "asleep_core", Origin: store.OriginXML,
		},
	})
	require.NoError(t, err)

	_, err = b.store.BlockRules().Create(t.Context(), store.BlockRule{
		UserID: b.bob.ID, Level: store.BlockSource, SourceID: b.bobSource.ID, Origin: store.BlockManual,
	})
	require.NoError(t, err)

	b.clock.Advance(time.Minute)
	createdID(t, b.post(t, blockRulesPath, `{"type":"heart_rate","to":"2022-01-01T00:00:00Z"}`))

	stored := b.storedRules(t, b.alice)
	require.Len(t, stored, 5)

	source := fmt.Sprintf(`"source":{"id":%d,"displayName":"Apple Watch"}`, b.aliceSource.ID)
	want := []string{
		fmt.Sprintf(`{"id":%d,"level":"type","type":"heart_rate","to":"2022-01-01T00:00:00Z","origin":"manual","blocked":0,`+
			`"createdAt":"2026-11-04T08:03:00Z"}`, stored[0].ID),
		fmt.Sprintf(`{"id":%d,"level":"record",`+source+`,"record":{"kind":"sample","start":"2026-11-09T23:00:00Z",`+
			`"end":"2026-11-10T07:00:00Z","type":"sleep_analysis"},"origin":"deletion","blocked":0,"createdAt":"2026-11-04T08:02:00Z"}`,
			stored[1].ID),
		fmt.Sprintf(`{"id":%d,"level":"record",`+source+`,"record":{"kind":"workout","start":"2026-11-10T06:00:00Z",`+
			`"end":"2026-11-10T06:30:00Z","activity":"running"},"origin":"deletion","blocked":0,"createdAt":"2026-11-04T08:01:00Z"}`,
			stored[2].ID),
		fmt.Sprintf(`{"id":%d,"level":"record",`+source+`,"record":{"kind":"sample","start":"2026-11-10T07:00:00Z",`+
			`"end":"2026-11-10T07:01:00Z","type":"body_mass","value":1},"origin":"deletion","blocked":0,`+
			`"createdAt":"2026-11-04T08:01:00Z"}`, stored[3].ID),
		fmt.Sprintf(`{"id":%d,"level":"sourceAndType",`+source+`,"type":"body_mass","from":"2019-01-01T00:00:00Z",`+
			`"origin":"manual","blocked":0,"createdAt":"2026-11-04T08:00:00Z"}`, stored[4].ID),
	}

	page := b.mustListRules(t, blockRulesPath+"?limit=2")
	requireRules(t, want[:2], page.Items)
	require.NotEmpty(t, page.NextCursor)

	page = b.mustListRules(t, blockRulesPath+"?limit=2&cursor="+page.NextCursor)
	requireRules(t, want[2:4], page.Items)
	require.NotEmpty(t, page.NextCursor)

	page = b.mustListRules(t, blockRulesPath+"?limit=2&cursor="+page.NextCursor)
	requireRules(t, want[4:], page.Items)
	require.Empty(t, page.NextCursor)

	requireRules(t, want, b.mustListRules(t, blockRulesPath).Items)

	bobCookie := "verve_session=" + b.mustCreateSession(t, b.bob)
	rec = accountRequest(t, b.handler, http.MethodGet, blockRulesPath, "", bobCookie)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, fmt.Sprintf(`{"items":[{"id":%d,"level":"source","source":{"id":%d,"displayName":"Apple Watch"},`+
		`"origin":"manual","blocked":0,"createdAt":"2026-11-04T08:02:00Z"}]}`, b.storedRules(t, b.bob)[0].ID, b.bobSource.ID),
		rec.Body.String())

	status, code := problemCode(t, b.get(t, blockRulesPath+"?cursor=not-a-cursor"))
	require.Equal(t, http.StatusUnprocessableEntity, status)
	require.Equal(t, "validation_failed", code)
}

// Given a user without rules, then the list answers an empty array, never null.
func TestListBlockRules_EmptyListIsAnEmptyArray(t *testing.T) {
	t.Parallel()

	b := newBlockRulesTest(t)

	rec := b.get(t, blockRulesPath)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, `{"items":[]}`, rec.Body.String())
}

// Given a token, even with every scope, then listing and creating rules answer 401. Given a session
// without the CSRF header or with another Origin, then creating a rule answers 403, as every
// state-changing request. Nothing changes then.
func TestBlockRules_RequireASessionAndTheCSRFChecks(t *testing.T) {
	t.Parallel()

	b := newBlockRulesTest(t)
	token, _ := b.mustCreateToken(t, b.alice, time.Time{}, store.ScopeRead, store.ScopeIngest)
	body := `{"type":"body_mass","deleteExisting":true}`
	before := b.state(t)

	requireProblem(t, bearerRequest(t, b.handler, http.MethodGet, blockRulesPath, "", token), http.StatusUnauthorized, "unauthorized")
	requireProblem(t, accountRequest(t, b.handler, http.MethodGet, blockRulesPath, ""), http.StatusUnauthorized, "unauthorized")
	requireProblem(t, bearerRequest(t, b.handler, http.MethodPost, blockRulesPath, body, token), http.StatusUnauthorized, "unauthorized")
	requireProblem(t, accountRequest(t, b.handler, http.MethodPost, blockRulesPath, body), http.StatusUnauthorized, "unauthorized")

	for name, headers := range map[string]map[string]string{
		"WithoutTheHeader": {"Origin": "http://example.com"},
		"OtherOrigin":      {"Verve-Csrf": "1", "Origin": "https://evil.example"},
	} {
		r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "http://example.com"+blockRulesPath, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")

		for key, value := range headers {
			r.Header.Set(key, value)
		}

		status, code := problemCode(t, serveWith(b.handler, r, b.aliceCookie))
		require.Equal(t, http.StatusForbidden, status, name)
		require.Equal(t, "csrf_failed", code, name)
	}

	require.Equal(t, before, b.state(t))
}
