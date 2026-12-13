package preferences

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/clock"
)

// mustLoad returns the location of the IANA name.
func mustLoad(t *testing.T, name string) *time.Location {
	t.Helper()

	loc, err := time.LoadLocation(name)
	require.NoError(t, err)

	return loc
}

// profileNow is 23:30 on 2026-12-12 in UTC, already 2026-12-13 in Europe/Paris and still 2026-12-12
// in America/Los_Angeles: the 13th birthday of a user born on 2013-12-13 in Paris only.
var profileNow = time.Date(2026, 12, 12, 23, 30, 0, 0, time.UTC)

// Given a profile patch whose values are in their range, the bounds included, or null, then Validate
// accepts it: a date of birth from 1900-01-01 to 13 years before today in the timezone of the user,
// whose today the Clock gives (criterion 5).
func TestValidateProfile_AcceptsTheValuesOfEachRange(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		timezone string
		now      time.Time
		patch    ProfilePatch
	}{
		{"nothing", "UTC", profileNow, ProfilePatch{}},
		{"every value null", "UTC", profileNow, ProfilePatch{
			DateOfBirth: Set[*string](nil), Sex: Set[*string](nil), Height: Set[*float64](nil),
		}},
		{"born on 1900-01-01", "UTC", profileNow, ProfilePatch{DateOfBirth: Set(new("1900-01-01"))}},
		{"born in 1989", "UTC", profileNow, ProfilePatch{DateOfBirth: Set(new("1989-04-12"))}},
		{"13 years old today in UTC", "UTC", profileNow, ProfilePatch{DateOfBirth: Set(new("2013-12-12"))}},
		{"13 years old today in Paris, still 12 in UTC", "Europe/Paris", profileNow,
			ProfilePatch{DateOfBirth: Set(new("2013-12-13"))}},
		{"born on 29 February, 13 years old on 1 March", "UTC", time.Date(2025, 3, 1, 12, 0, 0, 0, time.UTC),
			ProfilePatch{DateOfBirth: Set(new("2012-02-29"))}},
		{"female", "UTC", profileNow, ProfilePatch{Sex: Set(new("female"))}},
		{"male", "UTC", profileNow, ProfilePatch{Sex: Set(new("male"))}},
		{"not specified", "UTC", profileNow, ProfilePatch{Sex: Set(new("not_specified"))}},
		{"height 0.5 m", "UTC", profileNow, ProfilePatch{Height: Set(new(0.5))}},
		{"height 1.75 m", "UTC", profileNow, ProfilePatch{Height: Set(new(1.75))}},
		{"height 2.5 m", "UTC", profileNow, ProfilePatch{Height: Set(new(2.5))}},
		{"every value", "UTC", profileNow, ProfilePatch{
			DateOfBirth: Set(new("1989-04-12")), Sex: Set(new("female")), Height: Set(new(1.72)),
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			require.NoError(t, tc.patch.Validate(clock.NewFake(tc.now), mustLoad(t, tc.timezone)))
		})
	}
}

// Given a date of birth that is not a date, before 1900-01-01 or less than 13 years before today in
// the timezone of the user, a sex out of its list or a height out of 0.5 to 2.5 m, then Validate
// returns the error of its field, whose message is the code that the API answers with (criterion 5).
func TestValidateProfile_RefusesAValueOutOfItsRangeWithTheCodeOfItsField(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		timezone string
		now      time.Time
		patch    ProfilePatch
		want     error
		code     string
	}{
		{"date of birth not a date", "UTC", profileNow, ProfilePatch{DateOfBirth: Set(new("12/04/1989"))},
			ErrDateOfBirthInvalid, "date_of_birth_invalid"},
		{"date of birth on 30 February", "UTC", profileNow, ProfilePatch{DateOfBirth: Set(new("1989-02-30"))},
			ErrDateOfBirthInvalid, "date_of_birth_invalid"},
		{"date of birth without zeros", "UTC", profileNow, ProfilePatch{DateOfBirth: Set(new("1989-4-12"))},
			ErrDateOfBirthInvalid, "date_of_birth_invalid"},
		{"date of birth with a time", "UTC", profileNow, ProfilePatch{DateOfBirth: Set(new("1989-04-12T00:00:00Z"))},
			ErrDateOfBirthInvalid, "date_of_birth_invalid"},
		{"empty date of birth", "UTC", profileNow, ProfilePatch{DateOfBirth: Set(new(""))},
			ErrDateOfBirthInvalid, "date_of_birth_invalid"},
		{"born on 1899-12-31", "UTC", profileNow, ProfilePatch{DateOfBirth: Set(new("1899-12-31"))},
			ErrDateOfBirthInvalid, "date_of_birth_invalid"},
		{"13 years old tomorrow in UTC", "UTC", profileNow, ProfilePatch{DateOfBirth: Set(new("2013-12-13"))},
			ErrDateOfBirthInvalid, "date_of_birth_invalid"},
		{"13 years old today in Paris, tomorrow in Los Angeles", "America/Los_Angeles", profileNow,
			ProfilePatch{DateOfBirth: Set(new("2013-12-13"))}, ErrDateOfBirthInvalid, "date_of_birth_invalid"},
		{"born today", "UTC", profileNow, ProfilePatch{DateOfBirth: Set(new("2026-12-12"))},
			ErrDateOfBirthInvalid, "date_of_birth_invalid"},
		{"born in the future", "UTC", profileNow, ProfilePatch{DateOfBirth: Set(new("2030-01-01"))},
			ErrDateOfBirthInvalid, "date_of_birth_invalid"},
		{"born on 29 February, still 12 on 28 February", "UTC", time.Date(2025, 2, 28, 12, 0, 0, 0, time.UTC),
			ProfilePatch{DateOfBirth: Set(new("2012-02-29"))}, ErrDateOfBirthInvalid, "date_of_birth_invalid"},
		{"sex other", "UTC", profileNow, ProfilePatch{Sex: Set(new("other"))}, ErrSexInvalid, "sex_invalid"},
		{"sex in capitals", "UTC", profileNow, ProfilePatch{Sex: Set(new("Female"))}, ErrSexInvalid, "sex_invalid"},
		{"empty sex", "UTC", profileNow, ProfilePatch{Sex: Set(new(""))}, ErrSexInvalid, "sex_invalid"},
		{"height 0.49 m", "UTC", profileNow, ProfilePatch{Height: Set(new(0.49))}, ErrHeightInvalid, "height_invalid"},
		{"height 2.51 m", "UTC", profileNow, ProfilePatch{Height: Set(new(2.51))}, ErrHeightInvalid, "height_invalid"},
		{"height in centimeters", "UTC", profileNow, ProfilePatch{Height: Set(new(175.0))}, ErrHeightInvalid, "height_invalid"},
		{"height 0 m", "UTC", profileNow, ProfilePatch{Height: Set(new(0.0))}, ErrHeightInvalid, "height_invalid"},
		{"negative height", "UTC", profileNow, ProfilePatch{Height: Set(new(-1.75))}, ErrHeightInvalid, "height_invalid"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			err := tc.patch.Validate(clock.NewFake(tc.now), mustLoad(t, tc.timezone))
			require.ErrorIs(t, err, tc.want)
			require.EqualError(t, err, tc.code)
		})
	}
}

// Given several invalid values, then Validate returns the error of the first in the order
// dateOfBirth, sex, height.
func TestValidateProfile_ReturnsTheFirstInvalidFieldInTheOrderOfTheProfile(t *testing.T) {
	t.Parallel()

	clk, loc := clock.NewFake(profileNow), time.UTC

	require.ErrorIs(t, ProfilePatch{
		DateOfBirth: Set(new("1899-12-31")), Sex: Set(new("other")), Height: Set(new(3.0)),
	}.Validate(clk, loc), ErrDateOfBirthInvalid)

	require.ErrorIs(t, ProfilePatch{
		DateOfBirth: Set(new("1989-04-12")), Sex: Set(new("other")), Height: Set(new(3.0)),
	}.Validate(clk, loc), ErrSexInvalid)

	require.ErrorIs(t, ProfilePatch{Sex: Set(new("male")), Height: Set(new(3.0))}.Validate(clk, loc), ErrHeightInvalid)
}
