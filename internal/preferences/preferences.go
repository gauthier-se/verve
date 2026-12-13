// Package preferences holds the settings of each user that drive display and calculations (User
// preferences and profile): it checks them, merges a change into them and gives their effective
// values.
package preferences

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/gauthier-se/verve/internal/store"
)

// ErrTimezoneInvalid is returned for a timezone that is not an IANA name. Its message is the stable
// code that the API answers with.
var ErrTimezoneInvalid = errors.New("timezone_invalid")

// Recomputer recomputes the aggregates of a user whose timezone changed.
type Recomputer interface {
	// RecomputeAll deletes the aggregates of the user of userID and records the ranges of all their
	// types, through tx, the transaction that stores their new timezone.
	RecomputeAll(ctx context.Context, tx store.Repositories, userID int64) error
}

// Update validates patch, merges it into the preferences of the user of userID in st, and returns
// their preferences. A change of the effective timezone, such as from none, which is UTC, to
// Europe/Paris, recomputes the aggregates of the user with recomputer, in the transaction that
// stores the preferences (FR-10 of Storage and aggregates), so that the other preferences of the
// patch are stored with the timezone or not at all. It returns the error of the first invalid
// preference of patch, and store.ErrNotFound when no user has userID.
func Update(ctx context.Context, st store.Store, recomputer Recomputer, userID int64, patch Patch) (store.Preferences, error) {
	if err := patch.Validate(); err != nil {
		return store.Preferences{}, err
	}

	var prefs store.Preferences

	err := st.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		current, err := tx.Preferences().Get(ctx, userID)
		if err != nil {
			return err
		}

		if !patch.changes() {
			prefs = current

			return nil
		}

		prefs, err = tx.Preferences().Set(ctx, userID, patch.apply(current))
		if err != nil {
			return err
		}

		if sameLocation(current, prefs) {
			return nil
		}

		return recomputer.RecomputeAll(ctx, tx, userID)
	})
	if err != nil {
		return store.Preferences{}, err
	}

	return prefs, nil
}

// sameLocation reports whether a and b have the same effective timezone. A timezone that no longer
// loads differs from every other.
func sameLocation(a, b store.Preferences) bool {
	was, err := LocationOf(a)
	if err != nil {
		return false
	}

	is, err := LocationOf(b)

	return err == nil && was.String() == is.String()
}

// Location returns the effective timezone of the user of userID, read in preferences: the one they
// confirmed, or UTC until they confirm one.
func Location(ctx context.Context, preferences store.PreferencesRepository, userID int64) (*time.Location, error) {
	prefs, err := preferences.Get(ctx, userID)
	if err != nil {
		return nil, err
	}

	loc, err := LocationOf(prefs)
	if err != nil {
		return nil, fmt.Errorf("load timezone of user %d: %w", userID, err)
	}

	return loc, nil
}

// LocationOf returns the effective timezone of prefs: the one confirmed, or UTC without one.
func LocationOf(prefs store.Preferences) (*time.Location, error) {
	if prefs.Timezone == "" {
		return time.UTC, nil
	}

	return loadTimezone(prefs.Timezone)
}

// WeekStartOf returns the first day of the weeks of prefs: Sunday when the user chose it, and Monday
// otherwise (FR-4).
func WeekStartOf(prefs store.Preferences) time.Weekday {
	if prefs.WeekStart != nil && *prefs.WeekStart == WeekStartSunday {
		return time.Sunday
	}

	return time.Monday
}

// loadTimezone returns the location of the IANA timezone name, or ErrTimezoneInvalid. time.LoadLocation
// reads the database of the system, then the one that cmd/verve embeds, so that every name loads on a
// system without one. It also takes names that are not IANA names:
//   - the empty name, which stands for UTC, and Local, the zone of the server;
//   - the posix/ and right/ trees that many systems install beside the IANA names, which the
//     embedded database lacks, so that they would stop loading on another system. right/ counts
//     leap seconds.
func loadTimezone(name string) (*time.Location, error) {
	if name == "" || name == "Local" || strings.HasPrefix(name, "posix/") || strings.HasPrefix(name, "right/") {
		return nil, ErrTimezoneInvalid
	}

	loc, err := time.LoadLocation(name)
	if err != nil {
		return nil, ErrTimezoneInvalid
	}

	return loc, nil
}
