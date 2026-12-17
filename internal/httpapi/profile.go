package httpapi

import (
	"context"
	"net/http"
	"time"

	"github.com/danielgtaylor/huma/v2"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/preferences"
	"github.com/gauthier-se/verve/internal/store"
)

// Profile is the profile of the user of a session: each field with its origin, or null while
// unknown.
type Profile struct {
	DateOfBirth *ProfileDateOfBirth `json:"dateOfBirth" doc:"The date of birth, or null while unknown."`
	Sex         *ProfileSex         `json:"sex" doc:"The sex used for physiological formulas, or null while unknown."`
	Height      *ProfileHeight      `json:"height" doc:"The height, or null while unknown."`
}

// ProfileDateOfBirth is the date of birth of a profile with its origin.
type ProfileDateOfBirth struct {
	Value  string `json:"value" format:"date" example:"1989-04-12" doc:"The date of birth."`
	Origin string `json:"origin" enum:"user,apple_health" doc:"user for a value that the user set, apple_health for one of an import."`
}

// ProfileSex is the sex of a profile with its origin.
type ProfileSex struct {
	Value  string `json:"value" enum:"female,male,not_specified" doc:"The sex: formulas use the average of both variants for not_specified."`
	Origin string `json:"origin" enum:"user,apple_health" doc:"user for a value that the user set, apple_health for one of an import."`
}

// ProfileHeight is the height of a profile with its origin.
type ProfileHeight struct {
	Value  float64 `json:"value" example:"1.72" doc:"The height in meters."`
	Origin string  `json:"origin" enum:"user,apple_health" doc:"user for a value that the user set, apple_health for the latest value of height."`
}

// TransformSchema makes each field of the profile take null.
func (Profile) TransformSchema(_ huma.Registry, s *huma.Schema) *huma.Schema {
	return nullableObjects(s)
}

// nullableObjects makes each property of s that is an object, a reference to another schema, take
// null: Huma cannot make an object nullable, so that the generated client would type it without
// null.
func nullableObjects(s *huma.Schema) *huma.Schema {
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

// profileOutput is the response of the profile operations.
type profileOutput struct {
	Body Profile
}

// updateProfileInput is the input of PATCH /api/v1/account/profile. A value out of its range is
// refused with the code of its field rather than by the schema, which leaves the ranges out.
type updateProfileInput struct {
	Body struct {
		DateOfBirth Optional[string]  `json:"dateOfBirth,omitempty" doc:"The date of birth as YYYY-MM-DD, from 1900-01-01 to 13 years before today in the timezone of the user, or null to give the field back to Apple Health. Any other answers 422 date_of_birth_invalid."`
		Sex         Optional[string]  `json:"sex,omitempty" doc:"female, male or not_specified, or null to give the field back to Apple Health. Any other answers 422 sex_invalid."`
		Height      Optional[float64] `json:"height,omitempty" doc:"The height in meters, from 0.5 to 2.5, or null to give the field back to Apple Health. Any other answers 422 height_invalid."`
	}
}

// registerProfile registers GET and PATCH /api/v1/account/profile, which read and change the profile
// of the user of the session in st, today being the date of clk in their timezone.
func registerProfile(api huma.API, st store.Store, clk clock.Clock) {
	huma.Register(api, huma.Operation{
		OperationID: "get-profile",
		Method:      http.MethodGet,
		Path:        "/api/v1/account/profile",
		Summary:     "Get the profile of the current user",
		Description: "Returns the date of birth, the sex and the height of the user of the session, each with its " +
			"origin, user or apple_health, or null while unknown. Without a height of the user, the height is the " +
			"latest value of height.",
		Tags:     []string{"Account"},
		Security: sessionSecurity(),
		Errors:   []int{http.StatusUnauthorized},
	}, func(ctx context.Context, _ *struct{}) (*profileOutput, error) {
		principal, err := requireUser(ctx)
		if err != nil {
			return nil, err
		}

		profile, err := preferences.ReadProfile(ctx, st, principal.UserID)
		if err != nil {
			return nil, accountError("get profile", err)
		}

		return &profileOutput{Body: profileOf(profile)}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "update-profile",
		Method:      http.MethodPatch,
		Path:        "/api/v1/account/profile",
		Summary:     "Change the profile of the current user",
		Description: "Stores the values given in the body with the origin user, keeps the fields left out, and " +
			"returns the profile. null clears a value of the user, which gives the field back to Apple Health, " +
			"and keeps a value of Apple Health. A value out of its range answers 422 with the code of its field, " +
			"the first in the order dateOfBirth, sex, height when several are invalid, and changes nothing.",
		Tags:     []string{"Account"},
		Security: sessionSecurity(),
		Errors:   []int{http.StatusUnauthorized, http.StatusUnprocessableEntity},
	}, func(ctx context.Context, in *updateProfileInput) (*profileOutput, error) {
		principal, err := requireUser(ctx)
		if err != nil {
			return nil, err
		}

		profile, err := preferences.UpdateProfile(ctx, st, clk, principal.UserID, preferences.ProfilePatch{
			DateOfBirth: fieldOf(in.Body.DateOfBirth),
			Sex:         fieldOf(in.Body.Sex),
			Height:      fieldOf(in.Body.Height),
		})
		if err != nil {
			return nil, accountError("update profile", err)
		}

		return &profileOutput{Body: profileOf(profile)}, nil
	})
}

// profileOf returns profile as the API describes it.
func profileOf(profile preferences.Profile) Profile {
	var p Profile

	if dob := profile.DateOfBirth; dob != nil {
		p.DateOfBirth = &ProfileDateOfBirth{Value: dob.Value.Format(time.DateOnly), Origin: string(dob.Origin)}
	}

	if sex := profile.Sex; sex != nil {
		p.Sex = &ProfileSex{Value: sex.Value, Origin: string(sex.Origin)}
	}

	if height := profile.Height; height != nil {
		p.Height = &ProfileHeight{Value: height.Value, Origin: string(height.Origin)}
	}

	return p
}
