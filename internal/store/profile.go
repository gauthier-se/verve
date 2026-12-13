package store

import (
	"context"
	"time"
)

// ProfileOrigin is where a value of the profile of a user comes from (FR-9 of User preferences and
// profile).
type ProfileOrigin string

// The origins of a value of the profile.
const (
	// ProfileUser is a value that the user set, which imports never overwrite.
	ProfileUser ProfileOrigin = "user"
	// ProfileAppleHealth is a value of Apple Health.
	ProfileAppleHealth ProfileOrigin = "apple_health"
)

// ProfileField is a value of the profile of a user with its origin.
type ProfileField[T any] struct {
	Value  T
	Origin ProfileOrigin
}

// Profile is the profile stored for a user (FR-7 and FR-9 of User preferences and profile). A user
// without one has the zero Profile: each value is nil until the user or an import sets it.
// preferences.ProfilePatch checks the values.
type Profile struct {
	// DateOfBirth is the date of birth, at midnight UTC.
	DateOfBirth *ProfileField[time.Time]
	// Sex is female, male or not_specified.
	Sex *ProfileField[string]
	// Height is the height that the user set, in meters. The height of Apple Health is never stored:
	// it is read from the latest height value.
	Height *float64
}

// ProfilePrefill are the values of the profile that an import of Apple Health stores (FR-9 of User
// preferences and profile), each nil when the import leaves its field as it is.
type ProfilePrefill struct {
	// DateOfBirth is the date of birth, at midnight UTC.
	DateOfBirth *time.Time
	// Sex is female, male or not_specified.
	Sex *string
}

// ProfileRepository stores the profiles of the users. They are deleted with their user.
type ProfileRepository interface {
	// Get returns the profile of the user of userID, or ErrNotFound when no user has userID.
	Get(ctx context.Context, userID int64) (Profile, error)
	// Set replaces every value of the profile of the user of userID with those of profile, with
	// their origins, unsetting those that profile leaves nil, and returns their profile, or returns
	// ErrNotFound when no user has userID.
	Set(ctx context.Context, userID int64, profile Profile) (Profile, error)
	// Prefill stores each value of prefill that is not nil with the origin apple_health, in place of
	// the value of its field unless that value has the origin user, which imports never overwrite.
	// Each field is checked and set in one statement, so that a value that the user sets during an
	// import is never lost. It returns ErrNotFound when no user has userID and prefill has a value.
	Prefill(ctx context.Context, userID int64, prefill ProfilePrefill) error
}
