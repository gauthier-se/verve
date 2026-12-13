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

	"github.com/gauthier-se/verve/internal/store"
)

// profilePath is the path of the profile operations.
const profilePath = "/api/v1/account/profile"

// noProfile is the profile of a user without a value and without height data.
const noProfile = `{"dateOfBirth": null, "sex": null, "height": null}`

// patchProfile sends body as PATCH /api/v1/account/profile on h, an instance without a public URL, as
// the web app sends it, with the cookies, and returns the response.
func patchProfile(t *testing.T, h http.Handler, body string, cookies ...string) *httptest.ResponseRecorder {
	t.Helper()

	r := httptest.NewRequestWithContext(t.Context(), http.MethodPatch, "http://example.com"+profilePath,
		strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Verve-Csrf", "1")
	r.Header.Set("Origin", "http://example.com")

	return serveWith(h, r, cookies...)
}

// requireProfile checks that rec answers 200 with the profile want, as JSON.
func requireProfile(t *testing.T, rec *httptest.ResponseRecorder, want string) {
	t.Helper()

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, "application/json", rec.Header().Get("Content-Type"))
	require.JSONEq(t, want, rec.Body.String())
}

// profileDay is the first day of the height data of the tests of the profile.
var profileDay = time.Date(2026, 11, 1, 8, 0, 0, 0, time.UTC)

// mustStoreHeights stores, from source, the height samples of user, in meters, each a day after the
// previous one from day, and computes their aggregates, as an import does.
func (m metricsTest) mustStoreHeights(t *testing.T, user store.User, source store.Source, day time.Time,
	heights ...float64,
) {
	t.Helper()

	samples := make([]rawSample, 0, len(heights))
	for i, height := range heights {
		samples = append(samples, rawSample{source: source, start: day.AddDate(0, 0, i), value: height})
	}

	m.mustStoreRawSamples(t, user, m.mustTypeByKey(t, "height"), samples...)
	m.mustRecomputeAll(t, user)
	m.mustRunJobs(t)
}

// mustSetStoredProfile stores profile as the profile of user, as an import of Apple Health will.
func (m metricsTest) mustSetStoredProfile(t *testing.T, user store.User, profile store.Profile) {
	t.Helper()

	_, err := m.store.Profiles().Set(t.Context(), user.ID, profile)
	require.NoError(t, err)
}

// appleHealthProfile is a date of birth and a sex of Apple Health.
var appleHealthProfile = store.Profile{
	DateOfBirth: &store.ProfileField[time.Time]{
		Value: time.Date(1989, 4, 12, 0, 0, 0, 0, time.UTC), Origin: store.ProfileAppleHealth,
	},
	Sex: &store.ProfileField[string]{Value: "female", Origin: store.ProfileAppleHealth},
}

// Given a user without a profile and without height data, when they call GET
// /api/v1/account/profile, then it answers dateOfBirth, sex and height, each null (criterion 1).
func TestProfile_UserWithoutProfileOrHeightHasEveryFieldNull(t *testing.T) {
	t.Parallel()

	m := newMetricsTest(t)

	requireProfile(t, getWith(t, m.handler, profilePath, m.aliceCookie), noProfile)
}

// Given height data and no height of the user, then height answers the latest value of height in
// meters with the origin apple_health, whatever the data of another user, and a newer value shows at
// the next read once its aggregates are computed (criterion 2).
func TestProfile_HeightOfAppleHealthIsTheLatestHeightValue(t *testing.T) {
	t.Parallel()

	m := newMetricsTest(t)

	m.mustStoreHeights(t, m.alice, m.aliceSource, profileDay, 1.70, 1.71)
	m.mustStoreHeights(t, m.bob, m.bobSource, profileDay.AddDate(0, 0, 5), 1.85)

	appleHealth := `{"dateOfBirth": null, "sex": null, "height": {"value": %v, "origin": "apple_health"}}`

	requireProfile(t, getWith(t, m.handler, profilePath, m.aliceCookie), fmt.Sprintf(appleHealth, 1.71))

	m.mustStoreRawSamples(t, m.alice, m.mustTypeByKey(t, "height"),
		rawSample{source: m.aliceSource, start: profileDay.AddDate(0, 0, 3), value: 1.72})
	requireProfile(t, getWith(t, m.handler, profilePath, m.aliceCookie), fmt.Sprintf(appleHealth, 1.71))

	m.mustRecomputeAll(t, m.alice)
	m.mustRunJobs(t)
	requireProfile(t, getWith(t, m.handler, profilePath, m.aliceCookie), fmt.Sprintf(appleHealth, 1.72))
}

// Given the example of the Data and API notes, a date of birth of Apple Health, a sex of the user and
// height data, then GET answers it.
func TestProfile_TheExampleOfTheSpecIsAnswered(t *testing.T) {
	t.Parallel()

	m := newMetricsTest(t)

	m.mustStoreHeights(t, m.alice, m.aliceSource, profileDay, 1.72)
	m.mustSetStoredProfile(t, m.alice, store.Profile{
		DateOfBirth: appleHealthProfile.DateOfBirth,
		Sex:         &store.ProfileField[string]{Value: "female", Origin: store.ProfileUser},
	})

	requireProfile(t, getWith(t, m.handler, profilePath, m.aliceCookie), `{
		"dateOfBirth": {"value": "1989-04-12", "origin": "apple_health"},
		"sex": {"value": "female", "origin": "user"},
		"height": {"value": 1.72, "origin": "apple_health"}
	}`)
}

// Given a PATCH with plain values, then it stores them with the origin user, keeps the fields left
// out, and answers as GET does. A height of the user wins over the one of Apple Health, and a value
// of the user replaces one of Apple Health (criterion 3).
func TestProfile_PatchStoresPlainValuesWithTheOriginUser(t *testing.T) {
	t.Parallel()

	m := newMetricsTest(t)

	m.mustStoreHeights(t, m.alice, m.aliceSource, profileDay, 1.70)
	m.mustSetStoredProfile(t, m.alice, appleHealthProfile)

	for _, step := range []struct {
		body, want string
	}{
		{`{"height": 1.75}`, `{
			"dateOfBirth": {"value": "1989-04-12", "origin": "apple_health"},
			"sex": {"value": "female", "origin": "apple_health"},
			"height": {"value": 1.75, "origin": "user"}
		}`},
		{`{"sex": "not_specified"}`, `{
			"dateOfBirth": {"value": "1989-04-12", "origin": "apple_health"},
			"sex": {"value": "not_specified", "origin": "user"},
			"height": {"value": 1.75, "origin": "user"}
		}`},
		{`{"dateOfBirth": "1990-06-30", "sex": "male", "height": 1.8}`, `{
			"dateOfBirth": {"value": "1990-06-30", "origin": "user"},
			"sex": {"value": "male", "origin": "user"},
			"height": {"value": 1.8, "origin": "user"}
		}`},
		{`{}`, `{
			"dateOfBirth": {"value": "1990-06-30", "origin": "user"},
			"sex": {"value": "male", "origin": "user"},
			"height": {"value": 1.8, "origin": "user"}
		}`},
	} {
		requireProfile(t, patchProfile(t, m.handler, step.body, m.aliceCookie), step.want)
		requireProfile(t, getWith(t, m.handler, profilePath, m.aliceCookie), step.want)
	}

	requireProfile(t, getWith(t, m.handler, profilePath, "verve_session="+m.mustCreateSession(t, m.bob)), noProfile)
}

// Given null for a value of the user, then the field goes back to Apple Health: the height of the
// latest value at once, the date of birth and the sex null until an import stores them. Given null
// for a value of Apple Health, or for a field without a value, then nothing changes (criterion 4).
func TestProfile_PatchNullGivesTheFieldBackToAppleHealth(t *testing.T) {
	t.Parallel()

	m := newMetricsTest(t)

	m.mustStoreHeights(t, m.alice, m.aliceSource, profileDay, 1.70)
	requireProfile(t, patchProfile(t, m.handler, `{"dateOfBirth": "1990-06-30", "sex": "male", "height": 1.8}`,
		m.aliceCookie), `{
		"dateOfBirth": {"value": "1990-06-30", "origin": "user"},
		"sex": {"value": "male", "origin": "user"},
		"height": {"value": 1.8, "origin": "user"}
	}`)

	cleared := `{"dateOfBirth": null, "sex": null, "height": {"value": 1.7, "origin": "apple_health"}}`

	requireProfile(t, patchProfile(t, m.handler, `{"dateOfBirth": null, "sex": null, "height": null}`, m.aliceCookie),
		cleared)
	requireProfile(t, getWith(t, m.handler, profilePath, m.aliceCookie), cleared)

	requireProfile(t, patchProfile(t, m.handler, `{"dateOfBirth": null, "sex": null, "height": null}`, m.aliceCookie),
		cleared)

	m.mustSetStoredProfile(t, m.alice, appleHealthProfile)

	fromAppleHealth := `{
		"dateOfBirth": {"value": "1989-04-12", "origin": "apple_health"},
		"sex": {"value": "female", "origin": "apple_health"},
		"height": {"value": 1.7, "origin": "apple_health"}
	}`

	requireProfile(t, patchProfile(t, m.handler, `{"dateOfBirth": null, "sex": null, "height": null}`, m.aliceCookie),
		fromAppleHealth)
	requireProfile(t, getWith(t, m.handler, profilePath, m.aliceCookie), fromAppleHealth)
}

// Given a date of birth that is not a date, before 1900-01-01 or less than 13 years before today in
// the timezone of the user, a sex out of its list or a height out of 0.5 to 2.5 m, then PATCH answers
// 422 with the code of its field, and a request with an invalid value changes nothing (criterion 5).
func TestProfile_PatchRefusesAValueOutOfItsRangeWithTheCodeOfItsField(t *testing.T) {
	t.Parallel()

	m := newMetricsTest(t)

	stored := `{
		"dateOfBirth": {"value": "1990-06-30", "origin": "user"},
		"sex": {"value": "male", "origin": "user"},
		"height": {"value": 1.8, "origin": "user"}
	}`
	requireProfile(t, patchProfile(t, m.handler, `{"dateOfBirth": "1990-06-30", "sex": "male", "height": 1.8}`,
		m.aliceCookie), stored)

	for _, tc := range []struct {
		body, code string
	}{
		{`{"dateOfBirth": "30/06/1990"}`, "date_of_birth_invalid"},
		{`{"dateOfBirth": "1899-12-31"}`, "date_of_birth_invalid"},
		{`{"dateOfBirth": "2013-11-05"}`, "date_of_birth_invalid"},
		{`{"sex": "other"}`, "sex_invalid"},
		{`{"height": 0.49}`, "height_invalid"},
		{`{"height": 175}`, "height_invalid"},
		{`{"height": 1.75, "sex": "other"}`, "sex_invalid"},
		{`{"height": 3, "sex": "female", "dateOfBirth": "1900-01-01"}`, "height_invalid"},
	} {
		rec := patchProfile(t, m.handler, tc.body, m.aliceCookie)

		require.Equal(t, http.StatusUnprocessableEntity, rec.Code, tc.body)
		require.Equal(t, "application/problem+json", rec.Header().Get("Content-Type"), tc.body)
		require.JSONEq(t, fmt.Sprintf(`{"type":"about:blank","title":"Unprocessable Entity","status":422,"code":%q}`,
			tc.code), rec.Body.String(), tc.body)
	}

	requireProfile(t, getWith(t, m.handler, profilePath, m.aliceCookie), stored)
}

// Given a user whose today is a day after the one of UTC, then a date of birth 13 years before their
// today is accepted, and refused for a user without a timezone, whose today is the one of UTC
// (criterion 5).
func TestProfile_TheAgeOfTheDateOfBirthFollowsTheTimezoneOfTheUser(t *testing.T) {
	t.Parallel()

	m := newMetricsTest(t)
	// 12:00 on 2026-11-04 in UTC is 02:00 on 2026-11-05 in Pacific/Kiritimati, UTC+14.
	m.clock.Set(time.Date(2026, 11, 4, 12, 0, 0, 0, time.UTC))
	m.mustSetTimezone(t, m.alice, "Pacific/Kiritimati")

	requireProfile(t, patchProfile(t, m.handler, `{"dateOfBirth": "2013-11-05"}`, m.aliceCookie),
		`{"dateOfBirth": {"value": "2013-11-05", "origin": "user"}, "sex": null, "height": null}`)

	rec := patchProfile(t, m.handler, `{"dateOfBirth": "2013-11-05"}`, "verve_session="+m.mustCreateSession(t, m.bob))
	require.Equal(t, http.StatusUnprocessableEntity, rec.Code, rec.Body.String())
	require.JSONEq(t, `{"type":"about:blank","title":"Unprocessable Entity","status":422,"code":"date_of_birth_invalid"}`,
		rec.Body.String())
}

// Given no session, then GET and PATCH /api/v1/account/profile answer 401 unauthorized (criterion 6).
func TestProfile_RequireASession(t *testing.T) {
	t.Parallel()

	h := newAuthTest(t).handler(t, "")

	for _, rec := range []*httptest.ResponseRecorder{
		getWith(t, h, profilePath),
		patchProfile(t, h, `{"height": 1.75}`),
	} {
		require.Equal(t, http.StatusUnauthorized, rec.Code)
		require.JSONEq(t, unauthorizedBody, rec.Body.String())
	}
}

// Given the OpenAPI spec, then every field of the body of PATCH /api/v1/account/profile is optional
// and takes null, and every field of the profile takes null, so that the generated client sends a
// field, null, or nothing, and reads a field without a value.
func TestProfile_FieldsAreNullableInTheSpec(t *testing.T) {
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

	for name, wantRequired := range map[string][]string{
		"UpdateProfileInputBody": nil,
		"Profile":                {"dateOfBirth", "sex", "height"},
	} {
		schema := spec.Components.Schemas[name]
		require.ElementsMatch(t, wantRequired, schema.Required, name)

		var fields []string

		for field, raw := range schema.Properties {
			fields = append(fields, field)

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

			require.True(t, nullable, "%s.%s takes null: %s", name, field, raw)
		}

		require.ElementsMatch(t, []string{"dateOfBirth", "sex", "height"}, fields, name)
	}
}
