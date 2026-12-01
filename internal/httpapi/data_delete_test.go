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
	"github.com/gauthier-se/verve/internal/deletion"
	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/store"
)

// The paths of the deletions of data and of their preview.
const (
	dataDeletePath  = "/api/v1/data/delete"
	dataPreviewPath = "/api/v1/data/delete/preview"
)

// deleteHour is the start of the first weigh-in of the tests of the deletions.
var deleteHour = time.Date(2026, 11, 10, 7, 0, 0, 0, time.UTC)

// dataDeleteTest is a metricsTest whose handler flags duplicate workouts, with weigh-ins of alice
// from her watch an hour apart from deleteHour, a run of hers with a route, and a weigh-in of bob.
type dataDeleteTest struct {
	metricsTest

	weight store.MetricType
	// aliceWeights are the ids of the weigh-ins of alice, oldest first, and bobWeight the id of the
	// weigh-in of bob.
	aliceWeights []int64
	bobWeight    int64
	aliceRun     store.Workout
}

func newDataDeleteTest(t *testing.T) dataDeleteTest {
	t.Helper()

	activities, err := catalog.ShippedActivities()
	require.NoError(t, err)

	d := dataDeleteTest{metricsTest: newMetricsTestWith(t, func(deps *Deps) { deps.Activities = activities })}
	d.weight = d.mustTypeByKey(t, "body_mass")

	d.mustStoreSamples(t, d.alice, d.aliceSource, d.weight, deleteHour, deleteHour.Add(time.Hour), deleteHour.Add(2*time.Hour))
	d.mustStoreSamples(t, d.bob, d.bobSource, d.weight, deleteHour)

	d.aliceWeights = d.weightIDs(t, d.alice)
	d.bobWeight = d.weightIDs(t, d.bob)[0]

	stored, err := d.store.Workouts().Upsert(t.Context(), d.alice.ID, store.NewWorkout{
		Workout: store.Workout{
			SourceID: d.aliceSource.ID, Origin: store.OriginXML, Activity: "running",
			Start: deleteHour.Add(-time.Hour), End: deleteHour.Add(-30 * time.Minute), Duration: 1800,
			LocationType: store.LocationOutdoor, NaturalKey: []byte("run"),
		},
		OnConflict: store.ConflictIgnore,
	})
	require.NoError(t, err)

	require.NoError(t, d.store.Workouts().SetRoute(t.Context(), d.alice.ID, stored.ID, store.WorkoutRoute{
		Encoded: []byte{0x01}, Box: store.RouteBox{MinLat: 45.74, MinLon: 4.82, MaxLat: 45.76, MaxLon: 4.85},
		Distance: 5000, PointCount: 10, Polyline: "_p~iF~ps|U",
	}))

	d.aliceRun, err = d.store.Workouts().Get(t.Context(), d.alice.ID, stored.ID)
	require.NoError(t, err)

	return d
}

// weightIDs returns the ids of the weigh-ins of user, oldest first.
func (d dataDeleteTest) weightIDs(t *testing.T, user store.User) []int64 {
	t.Helper()

	samples, err := d.store.Samples().List(t.Context(), user.ID, store.SamplesQuery{
		TypeID: d.weight.ID, From: deleteHour.AddDate(0, 0, -10), To: deleteHour.AddDate(0, 0, 10), Limit: 100,
	})
	require.NoError(t, err)

	ids := []int64{}
	for _, s := range samples {
		ids = append(ids, s.ID)
	}

	return ids
}

// workoutIDs returns the ids of the workouts of alice.
func (d dataDeleteTest) workoutIDs(t *testing.T) []int64 {
	t.Helper()

	list, err := d.store.Workouts().List(t.Context(), d.alice.ID, store.WorkoutsQuery{
		From: deleteHour.AddDate(0, 0, -10), To: deleteHour.AddDate(0, 0, 10), Limit: 100, WithDuplicates: true,
	})
	require.NoError(t, err)

	ids := []int64{}
	for _, w := range list {
		ids = append(ids, w.ID)
	}

	return ids
}

// rules returns the block rules of alice of the source, type and source and type levels, and her
// record rules, sorted by id.
func (d dataDeleteTest) rules(t *testing.T) []store.BlockRule {
	t.Helper()

	keys := [][]byte{[]byte("run")}
	for _, start := range []time.Time{deleteHour, deleteHour.Add(time.Hour), deleteHour.Add(2 * time.Hour)} {
		keys = append(keys, []byte(d.weight.Key+start.Format(time.RFC3339Nano)))
	}

	rules, err := d.store.BlockRules().ListForBatch(t.Context(), d.alice.ID, keys)
	require.NoError(t, err)

	return rules
}

// deletionJobs returns the data.delete jobs of alice that did not run yet.
func (d dataDeleteTest) deletionJobs(t *testing.T) []store.Job {
	t.Helper()

	active, err := d.store.Jobs().ActiveJobs(t.Context(), ingest.SerialKey(d.alice.ID))
	require.NoError(t, err)

	var deletions []store.Job

	for _, job := range active {
		if job.Kind == deletion.KindDelete {
			deletions = append(deletions, job)
		}
	}

	return deletions
}

// deleteState is what a refused request must leave as it was: the weigh-ins and the workouts of alice, her
// rules, her deletion jobs and the audit log.
type deleteState struct {
	weights  []int64
	workouts []int64
	rules    []store.BlockRule
	jobs     []store.Job
	events   []recordedEvent
}

func (d dataDeleteTest) state(t *testing.T) deleteState {
	t.Helper()

	return deleteState{
		weights:  d.weightIDs(t, d.alice),
		workouts: d.workoutIDs(t),
		rules:    d.rules(t),
		jobs:     d.deletionJobs(t),
		events:   d.recordedEvents(t),
	}
}

// post sends body to path with the session of alice, as the web app does.
func (d dataDeleteTest) post(t *testing.T, path, body string) *httptest.ResponseRecorder {
	t.Helper()

	return accountRequest(t, d.handler, http.MethodPost, path, body, d.aliceCookie)
}

// jsonIDs returns values as a JSON array.
func jsonIDs(values ...int64) string {
	data, _ := json.Marshal(values)

	return string(data)
}

// rfc3339 returns t as RFC 3339.
func rfc3339(t time.Time) string {
	return t.Format(time.RFC3339)
}

// Given a session, when POST /api/v1/data/delete sends sampleIds and workoutIds of the user, one
// listed twice, an id of another user and an unknown id, then they are removed in the request, the
// workout with its route, and it answers 200 with the counts of what it removed, each record once.
// With block left out, each removed record has a record rule of origin deletion.
func TestDataDelete_RecordsAreRemovedInTheRequestAndCounted(t *testing.T) {
	t.Parallel()

	d := newDataDeleteTest(t)

	first := d.aliceWeights[0]
	body := fmt.Sprintf(`{"sampleIds":%s,"workoutIds":%s}`,
		jsonIDs(first, first, d.bobWeight, d.bobWeight+1000), jsonIDs(d.aliceRun.ID, d.aliceRun.ID+1000))

	rec := d.post(t, dataDeletePath, body)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, `{"samples":1,"workouts":1}`, rec.Body.String())

	require.Equal(t, d.aliceWeights[1:], d.weightIDs(t, d.alice))
	require.Empty(t, d.workoutIDs(t))
	require.Equal(t, []int64{d.bobWeight}, d.weightIDs(t, d.bob))

	_, err := d.store.Workouts().GetRoute(t.Context(), d.alice.ID, d.aliceRun.ID)
	require.ErrorIs(t, err, store.ErrNotFound)

	rules := d.rules(t)
	require.Len(t, rules, 2)

	for _, rule := range rules {
		require.Equal(t, store.BlockRecord, rule.Level)
		require.Equal(t, store.BlockDeletion, rule.Origin)
	}

	rec = d.post(t, dataDeletePath, body)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, `{"samples":0,"workouts":0}`, rec.Body.String(), "removed ids are skipped")
}

// Given 5,001 listed ids, one of them twice, then the deletion takes them: an id listed twice counts
// once toward the limit of 5,000.
func TestDataDelete_RecordsCountAnIDListedTwiceOnce(t *testing.T) {
	t.Parallel()

	d := newDataDeleteTest(t)

	listed := []int64{d.aliceWeights[0]}
	for i := range int64(4999) {
		listed = append(listed, d.aliceRun.ID+1000+i)
	}

	listed = append(listed, d.aliceWeights[0])

	for _, path := range []string{dataPreviewPath, dataDeletePath} {
		rec := d.post(t, path, fmt.Sprintf(`{"sampleIds":%s}`, jsonIDs(listed...)))
		require.Equal(t, http.StatusOK, rec.Code, path+": "+rec.Body.String())
	}

	require.Equal(t, d.aliceWeights[1:], d.weightIDs(t, d.alice))
}

// Given a deletion of records with block false, then no rule is created.
func TestDataDelete_RecordsWithoutBlockCreateNoRule(t *testing.T) {
	t.Parallel()

	d := newDataDeleteTest(t)

	rec := d.post(t, dataDeletePath, fmt.Sprintf(`{"sampleIds":%s,"block":false}`, jsonIDs(d.aliceWeights[0])))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, `{"samples":1,"workouts":0}`, rec.Body.String())
	require.Empty(t, d.rules(t))
}

// Given a scope, then the request creates the rule of its level with its time range, queues
// data.delete with the scope, and answers 202 with the counts that the scope matched.
func TestDataDelete_ScopeQueuesItsJobAndAnswers202WithWhatItMatched(t *testing.T) {
	t.Parallel()

	d := newDataDeleteTest(t)

	body := fmt.Sprintf(`{"sourceId":%d,"type":"body_mass","from":%q,"to":%q}`,
		d.aliceSource.ID, rfc3339(deleteHour.Add(time.Hour)), rfc3339(deleteHour.Add(3*time.Hour)))

	rec := d.post(t, dataDeletePath, body)
	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())
	require.JSONEq(t, `{"samples":2,"workouts":0}`, rec.Body.String())

	rules := d.rules(t)
	require.Len(t, rules, 1)
	require.Equal(t, store.BlockSourceAndType, rules[0].Level)
	require.Equal(t, deleteHour.Add(time.Hour), rules[0].From)
	require.Equal(t, deleteHour.Add(3*time.Hour), rules[0].To)

	jobs := d.deletionJobs(t)
	require.Len(t, jobs, 1)
	require.JSONEq(t, fmt.Sprintf(`{"sourceId":%d,"typeId":%d,"from":%q,"to":%q}`, d.aliceSource.ID, d.weight.ID,
		rfc3339(deleteHour.Add(time.Hour)), rfc3339(deleteHour.Add(3*time.Hour))), string(jobs[0].Payload))

	rec = d.post(t, dataDeletePath, fmt.Sprintf(`{"sourceId":%d}`, d.aliceSource.ID))
	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())
	require.JSONEq(t, `{"samples":3,"workouts":1}`, rec.Body.String(), "a source scope matches its workouts")
}

// Given POST /api/v1/data/delete/preview with either target, then it answers the counts and the
// period of what a deletion would remove, the first start and the last end in UTC, period left out
// when nothing matches, and changes nothing, block ignored.
func TestDataDeletePreview_AnswersTheCountsAndThePeriodAndChangesNothing(t *testing.T) {
	t.Parallel()

	d := newDataDeleteTest(t)
	before := d.state(t)

	period := func(start, end time.Time) string {
		return fmt.Sprintf(`"period":{"start":%q,"end":%q}`, rfc3339(start), rfc3339(end))
	}

	for _, tc := range []struct {
		name string
		body string
		want string
	}{
		{
			name: "Records",
			body: fmt.Sprintf(`{"sampleIds":%s,"workoutIds":%s,"block":true}`,
				jsonIDs(d.aliceWeights[2], d.aliceWeights[2], d.bobWeight), jsonIDs(d.aliceRun.ID)),
			want: `{"samples":1,"workouts":1,` + period(deleteHour.Add(-time.Hour), deleteHour.Add(2*time.Hour+time.Minute)) + `}`,
		},
		{
			name: "Source",
			body: fmt.Sprintf(`{"sourceId":%d,"block":false}`, d.aliceSource.ID),
			want: `{"samples":3,"workouts":1,` + period(deleteHour.Add(-time.Hour), deleteHour.Add(2*time.Hour+time.Minute)) + `}`,
		},
		{
			name: "TypeInARange",
			body: fmt.Sprintf(`{"type":"body_mass","from":%q,"to":%q}`, rfc3339(deleteHour), rfc3339(deleteHour.Add(time.Hour))),
			want: `{"samples":1,"workouts":0,` + period(deleteHour, deleteHour.Add(time.Minute)) + `}`,
		},
		{
			name: "Nothing",
			body: fmt.Sprintf(`{"type":"body_mass","from":%q}`, rfc3339(deleteHour.Add(5*time.Hour))),
			want: `{"samples":0,"workouts":0}`,
		},
		{
			name: "UnknownIDs",
			body: fmt.Sprintf(`{"workoutIds":%s}`, jsonIDs(d.aliceRun.ID+1000)),
			want: `{"samples":0,"workouts":0}`,
		},
	} {
		rec := d.post(t, dataPreviewPath, tc.body)
		require.Equal(t, http.StatusOK, rec.Code, tc.name+": "+rec.Body.String())
		require.JSONEq(t, tc.want, rec.Body.String(), tc.name)
	}

	require.Equal(t, before, d.state(t))
}

// Given a body with ids and a scope, or neither, more than 5,000 ids, a scope without source and
// type, or a to that is not after from, then both endpoints answer 422 validation_failed. An unknown
// type key, or a source of another user or that does not exist, answers 404 not_found, a source in a
// merge in progress 409 merge_in_progress, and a body larger than 128 KiB 413. Nothing changes then.
func TestDataDelete_RefusesAnInvalidBody(t *testing.T) {
	t.Parallel()

	d := newDataDeleteTest(t)

	old := d.mustResolveNamedSource(t, d.alice, "Ancienne montre", store.SourceWatch)
	merging := d.mustResolveNamedSource(t, d.alice, "Montre de prêt", store.SourceWatch)
	require.NoError(t, d.store.Sources().StartMerge(t.Context(), d.alice.ID, merging.ID, []int64{old.ID}))

	tooMany := make([]int64, 0, 5001)
	for i := range int64(5001) {
		tooMany = append(tooMany, i+1)
	}

	huge := `{"sampleIds":[` + strings.Repeat("1,", 70_000) + `1]}`

	before := d.state(t)

	for _, tc := range []struct {
		name   string
		body   string
		status int
		code   string
	}{
		{"IDsAndScope", fmt.Sprintf(`{"sampleIds":%s,"type":"body_mass"}`, jsonIDs(d.aliceWeights[0])), http.StatusUnprocessableEntity, "validation_failed"},
		{"IDsAndRange", fmt.Sprintf(`{"workoutIds":%s,"from":%q}`, jsonIDs(d.aliceRun.ID), rfc3339(deleteHour)), http.StatusUnprocessableEntity, "validation_failed"},
		{"Neither", `{"block":true}`, http.StatusUnprocessableEntity, "validation_failed"},
		{"EmptyIDs", `{"sampleIds":[],"workoutIds":[]}`, http.StatusUnprocessableEntity, "validation_failed"},
		{"TooManyIDs", fmt.Sprintf(`{"sampleIds":%s}`, jsonIDs(tooMany...)), http.StatusUnprocessableEntity, "validation_failed"},
		{"TooManyIDsTogether", fmt.Sprintf(`{"sampleIds":%s,"workoutIds":%s}`, jsonIDs(tooMany[:4000]...), jsonIDs(tooMany[:1001]...)), http.StatusUnprocessableEntity, "validation_failed"},
		{"RangeWithoutSourceAndType", fmt.Sprintf(`{"from":%q,"to":%q}`, rfc3339(deleteHour), rfc3339(deleteHour.Add(time.Hour))), http.StatusUnprocessableEntity, "validation_failed"},
		{"ToEqualToFrom", fmt.Sprintf(`{"type":"body_mass","from":%q,"to":%q}`, rfc3339(deleteHour), rfc3339(deleteHour)), http.StatusUnprocessableEntity, "validation_failed"},
		{"ToEqualToFromAtTheMillisecond", `{"type":"body_mass","from":"2026-11-10T07:00:00.0001Z","to":"2026-11-10T07:00:00.0009Z"}`, http.StatusUnprocessableEntity, "validation_failed"},
		{"ToBeforeFrom", fmt.Sprintf(`{"sourceId":%d,"from":%q,"to":%q}`, d.aliceSource.ID, rfc3339(deleteHour), rfc3339(deleteHour.Add(-time.Hour))), http.StatusUnprocessableEntity, "validation_failed"},
		{"UnknownType", `{"type":"no_such_type"}`, http.StatusNotFound, "not_found"},
		{"SourceOfAnotherUser", fmt.Sprintf(`{"sourceId":%d}`, d.bobSource.ID), http.StatusNotFound, "not_found"},
		{"UnknownSource", fmt.Sprintf(`{"sourceId":%d,"type":"body_mass"}`, d.bobSource.ID+1000), http.StatusNotFound, "not_found"},
		{"MergedSource", fmt.Sprintf(`{"sourceId":%d}`, old.ID), http.StatusConflict, "merge_in_progress"},
		{"MergeTarget", fmt.Sprintf(`{"sourceId":%d,"type":"body_mass"}`, merging.ID), http.StatusConflict, "merge_in_progress"},
		{"TooLarge", huge, http.StatusRequestEntityTooLarge, "bad_request"},
	} {
		for _, path := range []string{dataDeletePath, dataPreviewPath} {
			status, code := problemCode(t, d.post(t, path, tc.body))
			require.Equal(t, tc.status, status, "%s %s", tc.name, path)
			require.Equal(t, tc.code, code, "%s %s", tc.name, path)
		}
	}

	require.Equal(t, before, d.state(t))
}

// Given a token, even with every scope, then both endpoints answer 401. Given a session without the
// CSRF header or with another Origin, then both answer 403, as every state-changing request. Nothing
// changes then.
func TestDataDelete_RequiresASessionAndTheCSRFChecks(t *testing.T) {
	t.Parallel()

	d := newDataDeleteTest(t)
	token, _ := d.mustCreateToken(t, d.alice, time.Time{}, store.ScopeRead, store.ScopeIngest)
	body := fmt.Sprintf(`{"sampleIds":%s}`, jsonIDs(d.aliceWeights[0]))
	before := d.state(t)

	for _, path := range []string{dataDeletePath, dataPreviewPath} {
		requireProblem(t, bearerRequest(t, d.handler, http.MethodPost, path, body, token), http.StatusUnauthorized, "unauthorized")
		requireProblem(t, accountRequest(t, d.handler, http.MethodPost, path, body), http.StatusUnauthorized, "unauthorized")

		for name, headers := range map[string]map[string]string{
			"WithoutTheHeader": {"Origin": "http://example.com"},
			"OtherOrigin":      {"Verve-Csrf": "1", "Origin": "https://evil.example"},
		} {
			r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "http://example.com"+path, strings.NewReader(body))
			r.Header.Set("Content-Type", "application/json")

			for key, value := range headers {
				r.Header.Set(key, value)
			}

			status, code := problemCode(t, serveWith(d.handler, r, d.aliceCookie))
			require.Equal(t, http.StatusForbidden, status, "%s %s", name, path)
			require.Equal(t, "csrf_failed", code, "%s %s", name, path)
		}
	}

	require.Equal(t, before, d.state(t))
}

// Given deletions of records and of a scope, then each records data.deleted in its transaction, with
// the user as actor, the client of the request and the payload of the audit log spec, never the ids
// of records or values. The rules that they create record no block_rule.created, and the preview
// records nothing.
func TestDataDelete_RecordsDataDeletedWithTheClientOfTheRequest(t *testing.T) {
	t.Parallel()

	d := newDataDeleteTest(t)
	before := d.recordedEvents(t)

	rec := d.post(t, dataPreviewPath, fmt.Sprintf(`{"sourceId":%d}`, d.aliceSource.ID))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	rec = d.post(t, dataDeletePath, fmt.Sprintf(`{"sampleIds":%s,"workoutIds":%s}`, jsonIDs(d.aliceWeights[0]), jsonIDs(d.aliceRun.ID)))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	rec = d.post(t, dataDeletePath, fmt.Sprintf(`{"sourceId":%d,"type":"body_mass","from":%q,"block":false}`,
		d.aliceSource.ID, rfc3339(deleteHour.Add(time.Hour))))
	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())

	rec = d.post(t, dataDeletePath, `{"type":"body_mass","to":"2026-11-10T10:00:00+01:00"}`)
	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())

	require.Equal(t, append(before,
		recordedEvent{
			Type: "data.deleted", ActorID: d.alice.ID, ClientIP: "203.0.113.7", UserAgent: userAgent,
			Payload: `{"target":"records","block":true,"samples":1,"workouts":1}`,
		},
		recordedEvent{
			Type: "data.deleted", ActorID: d.alice.ID, ClientIP: "203.0.113.7", UserAgent: userAgent,
			Payload: fmt.Sprintf(`{"target":"scope","sourceId":%d,"type":"body_mass","from":%q,"block":false,"samples":2,"workouts":0}`,
				d.aliceSource.ID, rfc3339(deleteHour.Add(time.Hour))),
		},
		recordedEvent{
			Type: "data.deleted", ActorID: d.alice.ID, ClientIP: "203.0.113.7", UserAgent: userAgent,
			Payload: `{"target":"scope","type":"body_mass","to":"2026-11-10T09:00:00Z","block":true,"samples":1,"workouts":0}`,
		},
	), d.recordedEvents(t))
}
