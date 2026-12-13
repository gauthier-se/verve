package sqlite

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
	"github.com/gauthier-se/verve/internal/store/sqlite/sqlcgen"
)

// profiles implements store.ProfileRepository.
type profiles struct {
	q   queries
	clk clock.Clock
}

func (r profiles) Get(ctx context.Context, userID int64) (store.Profile, error) {
	row, err := r.q.read().GetProfile(ctx, userID)
	if errors.Is(err, sql.ErrNoRows) {
		err = store.ErrNotFound
	}

	if err != nil {
		return store.Profile{}, fmt.Errorf("get profile of user %d: %w", userID, err)
	}

	profile, err := profileOf(sqlcgen.UserProfile(row))
	if err != nil {
		return store.Profile{}, fmt.Errorf("get profile of user %d: %w", userID, err)
	}

	return profile, nil
}

func (r profiles) Set(ctx context.Context, userID int64, profile store.Profile) (store.Profile, error) {
	params := sqlcgen.SetProfileParams{UserID: userID, Height: nullFloat(profile.Height)}

	if dob := profile.DateOfBirth; dob != nil {
		params.DateOfBirth = sql.NullString{String: dob.Value.Format(time.DateOnly), Valid: true}
		params.DateOfBirthOrigin = sql.NullString{String: string(dob.Origin), Valid: true}
	}

	if sex := profile.Sex; sex != nil {
		params.Sex = sql.NullString{String: sex.Value, Valid: true}
		params.SexOrigin = sql.NullString{String: string(sex.Origin), Valid: true}
	}

	var row sqlcgen.UserProfile

	err := r.q.write(ctx, func(q *sqlcgen.Queries) error {
		var err error

		row, err = q.SetProfile(ctx, params)

		// The only foreign key of the profile is its user.
		if isForeignKeyError(err) {
			return store.ErrNotFound
		}

		return err
	})
	if err != nil {
		return store.Profile{}, fmt.Errorf("set profile of user %d: %w", userID, err)
	}

	stored, err := profileOf(row)
	if err != nil {
		return store.Profile{}, fmt.Errorf("set profile of user %d: %w", userID, err)
	}

	return stored, nil
}

func (r profiles) Prefill(ctx context.Context, userID int64, prefill store.ProfilePrefill) error {
	// A user has no row of their profile until a value is stored.
	if prefill.DateOfBirth == nil && prefill.Sex == nil {
		return nil
	}

	origin := string(store.ProfileAppleHealth)
	params := sqlcgen.PrefillProfileParams{UserID: userID, Sex: nullString(prefill.Sex)}

	if dob := prefill.DateOfBirth; dob != nil {
		params.DateOfBirth = sql.NullString{String: dob.Format(time.DateOnly), Valid: true}
		params.DateOfBirthOrigin = nullString(&origin)
	}

	if prefill.Sex != nil {
		params.SexOrigin = nullString(&origin)
	}

	err := r.q.write(ctx, func(q *sqlcgen.Queries) error {
		err := q.PrefillProfile(ctx, params)

		// The only foreign key of the profile is its user.
		if isForeignKeyError(err) {
			return store.ErrNotFound
		}

		return err
	})
	if err != nil {
		return fmt.Errorf("prefill profile of user %d: %w", userID, err)
	}

	return nil
}

// profileOf returns the profile of row.
func profileOf(row sqlcgen.UserProfile) (store.Profile, error) {
	profile := store.Profile{Height: fromNullFloat(row.Height)}

	if row.DateOfBirth.Valid {
		date, err := time.Parse(time.DateOnly, row.DateOfBirth.String)
		if err != nil {
			return store.Profile{}, fmt.Errorf("decode date of birth: %w", err)
		}

		profile.DateOfBirth = &store.ProfileField[time.Time]{
			Value: date, Origin: store.ProfileOrigin(row.DateOfBirthOrigin.String),
		}
	}

	if row.Sex.Valid {
		profile.Sex = &store.ProfileField[string]{Value: row.Sex.String, Origin: store.ProfileOrigin(row.SexOrigin.String)}
	}

	return profile, nil
}
