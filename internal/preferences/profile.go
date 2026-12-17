package preferences

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
)

// The errors of a value of the profile out of its range, whose messages are the stable codes that
// the API answers with (Data and API notes of User preferences and profile).
var (
	ErrDateOfBirthInvalid = errors.New("date_of_birth_invalid")
	ErrSexInvalid         = errors.New("sex_invalid")
	ErrHeightInvalid      = errors.New("height_invalid")
)

// The sexes of the profile (FR-7).
const (
	SexFemale       = "female"
	SexMale         = "male"
	SexNotSpecified = "not_specified"
)

// The ranges of the profile (FR-7).
const (
	// minAge is the age in whole years that a date of birth gives at least.
	minAge = 13
	// minHeight and maxHeight bound the height, in meters.
	minHeight = 0.5
	maxHeight = 2.5
)

// heightKey is the key of the metric type whose latest value is the height of Apple Health.
const heightKey = "height"

// sexes are the values of the sex.
var sexes = []string{SexFemale, SexMale, SexNotSpecified}

// firstDateOfBirth is the earliest date of birth.
var firstDateOfBirth = time.Date(1900, time.January, 1, 0, 0, 0, 0, time.UTC)

// ProfilePatch is a change of the profile by its user: each Field set stores its value with the
// origin user, and nil gives the field back to Apple Health (FR-9).
type ProfilePatch struct {
	// DateOfBirth is a date as YYYY-MM-DD.
	DateOfBirth Field[*string]
	// Sex is female, male or not_specified.
	Sex Field[*string]
	// Height is in meters.
	Height Field[*float64]
}

// Validate returns the error of the first value of p out of its range, in the order dateOfBirth,
// sex, height, or nil when they all are in theirs (FR-7). A date of birth is from 1900-01-01 to 13
// years before today, the date of the time of clk in loc, the timezone of the user.
func (p ProfilePatch) Validate(clk clock.Clock, loc *time.Location) error {
	_, err := p.validate(clk.Now().In(loc))

	return err
}

// validate returns the date of birth that p sets, parsed, nil when it sets none, or the error of the
// first value of p out of its range, today being the date of now.
func (p ProfilePatch) validate(now time.Time) (*time.Time, error) {
	var dateOfBirth *time.Time

	if p.DateOfBirth.Value != nil {
		date, ok := parseDateOfBirth(*p.DateOfBirth.Value, now)
		if !ok {
			return nil, ErrDateOfBirthInvalid
		}

		dateOfBirth = &date
	}

	if !oneOf(p.Sex.Value, sexes) {
		return nil, ErrSexInvalid
	}

	if height := p.Height.Value; height != nil && (*height < minHeight || *height > maxHeight) {
		return nil, ErrHeightInvalid
	}

	return dateOfBirth, nil
}

// parseDateOfBirth returns the date of value, and false unless it is a date from 1900-01-01 to minAge
// years before the date of now: a user born on 29 February is 13 on 1 March of a year without one.
func parseDateOfBirth(value string, now time.Time) (time.Time, bool) {
	date, err := time.Parse(time.DateOnly, value)
	if err != nil || date.Before(firstDateOfBirth) {
		return time.Time{}, false
	}

	return date, ageOn(date, now) >= minAge
}

// ageOn returns the age in whole years on the date of today of a user born on dateOfBirth, at
// midnight UTC: a user born on 29 February has their birthday on 1 March of a year without one.
func ageOn(dateOfBirth, today time.Time) int {
	year, month, day := today.Date()
	date := time.Date(year, month, day, 0, 0, 0, 0, time.UTC)

	age := year - dateOfBirth.Year()
	if dateOfBirth.AddDate(age, 0, 0).After(date) {
		age--
	}

	return age
}

// Profile is the effective profile of a user (FR-7 and FR-9): each value with its origin, nil while
// unknown.
type Profile struct {
	// DateOfBirth is the date of birth, at midnight UTC.
	DateOfBirth *store.ProfileField[time.Time]
	// Sex is female, male or not_specified.
	Sex *store.ProfileField[string]
	// Height is in meters: the height that the user set, or without one the latest value of height,
	// with the origin apple_health.
	Height *store.ProfileField[float64]
}

// ReadProfile returns the profile of the user of userID, read through repos, or store.ErrNotFound
// when no user has userID. Without a height of the user, the height is the latest value of height,
// the last of its daily aggregates, so that the source priorities apply and a new value shows once
// its aggregates are computed (FR-9).
func ReadProfile(ctx context.Context, repos store.Repositories, userID int64) (Profile, error) {
	stored, err := repos.Profiles().Get(ctx, userID)
	if err != nil {
		return Profile{}, err
	}

	return effectiveProfile(ctx, repos, userID, stored)
}

// UpdateProfile validates patch, today being the date of the time of clk in the timezone of the user
// of userID, merges it into their profile in st, and returns their profile as ReadProfile does. A
// value of patch is stored with the origin user, and nil clears a value of the user, which gives the
// field back to Apple Health, and keeps a value of Apple Health (FR-9). It returns the error of the
// first invalid value of patch, and changes nothing then, and store.ErrNotFound when no user has
// userID.
func UpdateProfile(ctx context.Context, st store.Store, clk clock.Clock, userID int64, patch ProfilePatch) (Profile, error) {
	var profile Profile

	err := st.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		loc, err := Location(ctx, tx.Preferences(), userID)
		if err != nil {
			return err
		}

		dateOfBirth, err := patch.validate(clk.Now().In(loc))
		if err != nil {
			return err
		}

		stored, err := tx.Profiles().Get(ctx, userID)
		if err != nil {
			return err
		}

		// A user has no row of their profile until a value is stored, so that a patch that changes
		// nothing, such as null for a field without a value, stores nothing.
		if merged, changed := patch.apply(stored, dateOfBirth); changed {
			stored, err = tx.Profiles().Set(ctx, userID, merged)
			if err != nil {
				return err
			}
		}

		profile, err = effectiveProfile(ctx, tx, userID, stored)

		return err
	})
	if err != nil {
		return Profile{}, err
	}

	return profile, nil
}

// AppleHealthValues are the values of the profile that an import reads from Apple Health, each empty
// when the import has none.
type AppleHealthValues struct {
	// DateOfBirth is a date as YYYY-MM-DD, as received.
	DateOfBirth string
	// Sex is female, male or not_specified.
	Sex string
}

// PrefillProfile stores values, read by an import created at createdAt, through repos with the
// origin apple_health in the profile of the user of userID, each while its field has no value of
// the user (FR-9). A date of birth that FR-7 refuses, today being the date of createdAt in the
// timezone of the user so that a resumed import stores what an uninterrupted one does, a sex out of
// its list and an empty value leave their field as it is. It returns store.ErrNotFound when no user
// has userID.
func PrefillProfile(ctx context.Context, repos store.Repositories, userID int64, createdAt time.Time, values AppleHealthValues) error {
	var prefill store.ProfilePrefill

	if values.DateOfBirth != "" {
		loc, err := Location(ctx, repos.Preferences(), userID)
		if err != nil {
			return err
		}

		if date, ok := parseDateOfBirth(values.DateOfBirth, createdAt.In(loc)); ok {
			prefill.DateOfBirth = &date
		}
	}

	if slices.Contains(sexes, values.Sex) {
		prefill.Sex = &values.Sex
	}

	return repos.Profiles().Prefill(ctx, userID, prefill)
}

// apply returns profile with the values that p sets, dateOfBirth being the date of birth of p,
// parsed: a value with the origin user, and for nil, no value in place of a value of the user. It
// also reports whether it changed profile.
func (p ProfilePatch) apply(profile store.Profile, dateOfBirth *time.Time) (store.Profile, bool) {
	var changed [3]bool

	if p.DateOfBirth.Set {
		profile.DateOfBirth, changed[0] = applyValue(profile.DateOfBirth, dateOfBirth)
	}

	if p.Sex.Set {
		profile.Sex, changed[1] = applyValue(profile.Sex, p.Sex.Value)
	}

	if p.Height.Set && (p.Height.Value != nil || profile.Height != nil) {
		profile.Height, changed[2] = p.Height.Value, true
	}

	return profile, changed != [3]bool{}
}

// applyValue returns value with the origin user, or for nil, no value in place of a value of the
// user, and current otherwise, which it reports as unchanged.
func applyValue[T any](current *store.ProfileField[T], value *T) (*store.ProfileField[T], bool) {
	switch {
	case value != nil:
		return &store.ProfileField[T]{Value: *value, Origin: store.ProfileUser}, true
	case current != nil && current.Origin == store.ProfileUser:
		return nil, true
	default:
		return current, false
	}
}

// effectiveProfile returns the profile of stored, the stored profile of the user of userID, with
// the latest value of height read through repos when the user set no height.
func effectiveProfile(ctx context.Context, repos store.Repositories, userID int64, stored store.Profile) (Profile, error) {
	profile := Profile{DateOfBirth: stored.DateOfBirth, Sex: stored.Sex}

	if stored.Height != nil {
		profile.Height = &store.ProfileField[float64]{Value: *stored.Height, Origin: store.ProfileUser}

		return profile, nil
	}

	height, ok, err := latestHeight(ctx, repos, userID)
	if err != nil {
		return Profile{}, err
	}

	if ok {
		profile.Height = &store.ProfileField[float64]{Value: height, Origin: store.ProfileAppleHealth}
	}

	return profile, nil
}

// latestHeight returns the latest value of height of the user of userID, in meters: the last of its
// latest daily aggregate, the one of the series of height with the statistic last. It returns false
// without one, such as without the type of height in the catalog.
func latestHeight(ctx context.Context, repos store.Repositories, userID int64) (float64, bool, error) {
	metricType, err := repos.MetricTypes().GetByKey(ctx, heightKey)
	if errors.Is(err, store.ErrNotFound) {
		return 0, false, nil
	}

	if err != nil {
		return 0, false, fmt.Errorf("read latest height: %w", err)
	}

	row, err := repos.Aggregates().LatestDaily(ctx, userID, metricType.ID)
	if errors.Is(err, store.ErrNotFound) {
		return 0, false, nil
	}

	if err != nil {
		return 0, false, fmt.Errorf("read latest height: %w", err)
	}

	return *row.Last, true, nil
}
