package preferences

import (
	"errors"
	"time"

	"github.com/gauthier-se/verve/internal/clock"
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
	if p.DateOfBirth.Value != nil && !validDateOfBirth(*p.DateOfBirth.Value, clk.Now().In(loc)) {
		return ErrDateOfBirthInvalid
	}

	if !oneOf(p.Sex.Value, sexes) {
		return ErrSexInvalid
	}

	if height := p.Height.Value; height != nil && (*height < minHeight || *height > maxHeight) {
		return ErrHeightInvalid
	}

	return nil
}

// validDateOfBirth reports whether value is a date from 1900-01-01 to minAge years before the date
// of now: a user born on 29 February is 13 on 1 March of a year without one.
func validDateOfBirth(value string, now time.Time) bool {
	date, err := time.Parse(time.DateOnly, value)
	if err != nil || date.Before(firstDateOfBirth) {
		return false
	}

	year, month, day := now.Date()
	today := time.Date(year, month, day, 0, 0, 0, 0, time.UTC)

	return !date.AddDate(minAge, 0, 0).After(today)
}
