package httpapi

import (
	"context"
	"net/http"

	"github.com/danielgtaylor/huma/v2"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/preferences"
	"github.com/gauthier-se/verve/internal/store"
)

// EffectiveHeartRate are the effective heart rate values of the user of a session, the ones that the
// workouts use.
type EffectiveHeartRate struct {
	MaxHeartRate          *EffectiveMaxHeartRate     `json:"maxHeartRate" doc:"The maximum heart rate, or null without a manual value or a date of birth."`
	RestingHeartRate      *EffectiveRestingHeartRate `json:"restingHeartRate" doc:"The resting heart rate, or null without a manual value or a resting heart rate in the last 30 days."`
	ZoneMethod            string                     `json:"zoneMethod" enum:"percent_max,karvonen,custom" doc:"The zone method: percent_max when the user chose none."`
	Zones                 []int                      `json:"zones" nullable:"true" minItems:"5" maxItems:"5" example:"[117,130,143,156,169]" doc:"The lower bounds of the 5 zones in bpm, rounded to the nearest bpm, or null when the method needs a value that is unknown. Zone 5 has no upper bound."`
	SuggestedMaxHeartRate *int                       `json:"suggestedMaxHeartRate" nullable:"true" example:"191" doc:"The highest daily maximum of heart_rate of the last 12 months in bpm, rounded to the nearest bpm, when it exceeds the maximum or the maximum is unknown, or null otherwise."`
}

// EffectiveMaxHeartRate is the maximum heart rate of the effective values with its origin.
type EffectiveMaxHeartRate struct {
	Value  int    `json:"value" example:"182" doc:"The maximum heart rate in bpm."`
	Origin string `json:"origin" enum:"manual,estimated" doc:"manual for a value that the user set, estimated for the Tanaka estimate from the date of birth."`
}

// EffectiveRestingHeartRate is the resting heart rate of the effective values with its origin.
type EffectiveRestingHeartRate struct {
	Value  int    `json:"value" example:"52" doc:"The resting heart rate in bpm."`
	Origin string `json:"origin" enum:"manual,median" doc:"manual for a value that the user set, median for the median of the daily means of resting_heart_rate of the last 30 days."`
}

// TransformSchema makes the maximum and the resting heart rate take null: Huma cannot make an object
// nullable, so that the generated client would type them without null.
func (EffectiveHeartRate) TransformSchema(_ huma.Registry, s *huma.Schema) *huma.Schema {
	for name, property := range s.Properties {
		if property.Ref == "" {
			continue
		}

		s.Properties[name] = &huma.Schema{
			Description: property.Description,
			AnyOf:       []*huma.Schema{{Ref: property.Ref}, {Type: huma.TypeNull}},
		}
	}

	return s
}

// heartRateOutput is the response of GET /api/v1/account/heart-rate.
type heartRateOutput struct {
	Body EffectiveHeartRate
}

// registerHeartRate registers GET /api/v1/account/heart-rate, which reads the effective heart rate
// values of the user of the session in st, today being the date of clk in their timezone.
func registerHeartRate(api huma.API, st store.Store, clk clock.Clock) {
	huma.Register(api, huma.Operation{
		OperationID: "get-heart-rate",
		Method:      http.MethodGet,
		Path:        "/api/v1/account/heart-rate",
		Summary:     "Get the effective heart rate values of the current user",
		Description: "Returns the maximum and the resting heart rate of the user of the session with their origins, " +
			"the lower bounds of the 5 zones of their zone method in bpm, and the suggested maximum, the ones " +
			"that the workouts use.",
		Tags:     []string{"Account"},
		Security: sessionSecurity(),
		Errors:   []int{http.StatusUnauthorized},
	}, func(ctx context.Context, _ *struct{}) (*heartRateOutput, error) {
		principal, err := requireUser(ctx)
		if err != nil {
			return nil, err
		}

		hr, err := preferences.EffectiveHeartRate(ctx, st, clk, principal.UserID)
		if err != nil {
			return nil, accountError("get heart rate", err)
		}

		return &heartRateOutput{Body: effectiveHeartRateOf(hr)}, nil
	})
}

// effectiveHeartRateOf returns hr as the API describes it.
func effectiveHeartRateOf(hr preferences.HeartRate) EffectiveHeartRate {
	out := EffectiveHeartRate{ZoneMethod: hr.ZoneMethod, Zones: hr.Zones, SuggestedMaxHeartRate: hr.SuggestedMaxHeartRate}

	if hr.MaxHeartRate != nil {
		out.MaxHeartRate = &EffectiveMaxHeartRate{Value: hr.MaxHeartRate.Value, Origin: string(hr.MaxHeartRate.Origin)}
	}

	if hr.RestingHeartRate != nil {
		out.RestingHeartRate = &EffectiveRestingHeartRate{
			Value: hr.RestingHeartRate.Value, Origin: string(hr.RestingHeartRate.Origin),
		}
	}

	return out
}
