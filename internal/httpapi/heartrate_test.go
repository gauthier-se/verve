package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/store"
)

// heartRatePath is the path of the effective heart rate values.
const heartRatePath = "/api/v1/account/heart-rate"

// requireHeartRate checks that rec answers 200 with the effective heart rate values want, as JSON.
func requireHeartRate(t *testing.T, rec *httptest.ResponseRecorder, want string) {
	t.Helper()

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, "application/json", rec.Header().Get("Content-Type"))
	require.JSONEq(t, want, rec.Body.String())
}

// Given no session, then GET /api/v1/account/heart-rate answers 401 unauthorized (criterion 6).
func TestHeartRate_RequiresASession(t *testing.T) {
	t.Parallel()

	rec := getWith(t, newAuthTest(t).handler(t, ""), heartRatePath)

	require.Equal(t, http.StatusUnauthorized, rec.Code)
	require.JSONEq(t, unauthorizedBody, rec.Body.String())
}

// Given a user without heart rate settings, date of birth or heart rate data, then GET answers every
// value null and the method percent_max (criterion 6).
func TestHeartRate_UserWithoutValuesHasNoZones(t *testing.T) {
	t.Parallel()

	m := newMetricsTest(t)

	requireHeartRate(t, getWith(t, m.handler, heartRatePath, m.aliceCookie), `{
		"maxHeartRate": null,
		"restingHeartRate": null,
		"zoneMethod": "percent_max",
		"zones": null,
		"suggestedMaxHeartRate": null
	}`)
}

// Given the example of the Data and API notes, a user of 37 on 2026-11-04 with the method karvonen,
// resting heart rate data of the last 30 days and a heart rate of 191 bpm this year, then GET answers
// it from the daily aggregates of their samples, whatever the data of another user (criterion 6).
func TestHeartRate_TheExampleOfTheSpecIsAnswered(t *testing.T) {
	t.Parallel()

	m := newMetricsTest(t)

	_, err := m.store.Preferences().Set(t.Context(), m.alice.ID, store.Preferences{
		HeartRate: store.HeartRate{ZoneMethod: new("karvonen")},
	})
	require.NoError(t, err)
	m.mustSetStoredProfile(t, m.alice, store.Profile{DateOfBirth: appleHealthProfile.DateOfBirth})

	day := func(month time.Month, date int) time.Time { return time.Date(2026, month, date, 8, 0, 0, 0, time.UTC) }

	m.mustStoreRawSamples(t, m.alice, m.mustTypeByKey(t, "resting_heart_rate"),
		rawSample{source: m.aliceSource, start: day(10, 20), value: 50},
		rawSample{source: m.aliceSource, start: day(10, 28), value: 52},
		rawSample{source: m.aliceSource, start: day(11, 3), value: 54})
	m.mustStoreRawSamples(t, m.alice, m.mustTypeByKey(t, "heart_rate"),
		rawSample{source: m.aliceSource, start: day(6, 1), value: 191},
		rawSample{source: m.aliceSource, start: day(11, 3), value: 150})
	m.mustStoreRawSamples(t, m.bob, m.mustTypeByKey(t, "heart_rate"),
		rawSample{source: m.bobSource, start: day(11, 3), value: 220})
	m.mustRecomputeAll(t, m.alice)
	m.mustRecomputeAll(t, m.bob)
	m.mustRunJobs(t)

	requireHeartRate(t, getWith(t, m.handler, heartRatePath, m.aliceCookie), `{
		"maxHeartRate": {"value": 182, "origin": "estimated"},
		"restingHeartRate": {"value": 52, "origin": "median"},
		"zoneMethod": "karvonen",
		"zones": [117, 130, 143, 156, 169],
		"suggestedMaxHeartRate": 191
	}`)
}

// Given the OpenAPI spec, then every field of the effective heart rate values is required, and each
// but zoneMethod takes null, so that the generated client reads a value that is unknown.
func TestHeartRate_UnknownValuesAreNullableInTheSpec(t *testing.T) {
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

	schema := spec.Components.Schemas["EffectiveHeartRate"]
	require.ElementsMatch(t,
		[]string{"maxHeartRate", "restingHeartRate", "zoneMethod", "zones", "suggestedMaxHeartRate"}, schema.Required)

	for field, raw := range schema.Properties {
		var property struct {
			Type  any `json:"type"`
			AnyOf []struct {
				Type string `json:"type"`
			} `json:"anyOf"`
		}
		require.NoError(t, json.Unmarshal(raw, &property), field)

		nullable := false
		if types, ok := property.Type.([]any); ok {
			nullable = len(types) == 2 && types[1] == "null"
		}

		for _, option := range property.AnyOf {
			nullable = nullable || option.Type == "null"
		}

		require.Equal(t, field != "zoneMethod", nullable, "%s takes null: %s", field, raw)
	}
}
