package storetest

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
)

// haeTime is when the suite starts. It has sub-millisecond digits and a non-UTC zone, so that the
// suite checks that times are truncated to the millisecond and returned in UTC.
var haeTime = time.Date(2026, 12, 1, 8, 0, 0, 123_456_789, time.FixedZone("CET", 3600))

// haeMillis returns t in UTC, truncated to the millisecond, as the store returns it.
func haeMillis(t time.Time) time.Time {
	return time.UnixMilli(t.UnixMilli()).UTC()
}

// RunHAEAutomations runs the HAEAutomationsRepository contract against the stores returned by
// newStore.
func RunHAEAutomations(t *testing.T, newStore NewStoreFunc) {
	t.Helper()

	// Given RecordRequest of an automation, then List returns it with its name and the time of the
	// request, and neither time of completion nor of data. Given RecordRequest again, then the name
	// and the time of the request are replaced, and the times of completion are kept.
	t.Run("RecordRequestCreatesThenUpdatesTheAutomation", func(t *testing.T) {
		t.Parallel()

		clk := clock.NewFake(haeTime)
		s := newStore(t, clk)
		ctx := t.Context()
		alice := mustCreateUser(ctx, t, s.Users(), newUser("alice", ""))

		require.NoError(t, s.HAEAutomations().RecordRequest(ctx, alice.ID, "auto-1", "Verve metrics"))

		got, err := s.HAEAutomations().List(ctx, alice.ID)
		require.NoError(t, err)
		require.Equal(t, []store.HAEAutomation{{
			ID: "auto-1", Name: "Verve metrics", LastRequestAt: haeMillis(haeTime),
		}}, got)

		require.NoError(t, s.HAEAutomations().RecordCompleted(ctx, alice.ID, "auto-1", true))

		clk.Advance(time.Hour)

		require.NoError(t, s.HAEAutomations().RecordRequest(ctx, alice.ID, "auto-1", "Renamed"))

		got, err = s.HAEAutomations().List(ctx, alice.ID)
		require.NoError(t, err)
		require.Equal(t, []store.HAEAutomation{{
			ID:              "auto-1",
			Name:            "Renamed",
			LastRequestAt:   haeMillis(haeTime.Add(time.Hour)),
			LastCompletedAt: haeMillis(haeTime),
			LastDataAt:      haeMillis(haeTime),
		}}, got)
	})

	// Given a completion with data, then it sets the time of completion and the time of data to the
	// current time. Given a completion without data, then it sets the time of completion only.
	t.Run("RecordCompletedSetsTheTimeOfDataOnlyWithData", func(t *testing.T) {
		t.Parallel()

		clk := clock.NewFake(haeTime)
		s := newStore(t, clk)
		ctx := t.Context()
		alice := mustCreateUser(ctx, t, s.Users(), newUser("alice", ""))

		require.NoError(t, s.HAEAutomations().RecordRequest(ctx, alice.ID, "auto-1", "Verve metrics"))

		clk.Advance(time.Minute)
		require.NoError(t, s.HAEAutomations().RecordCompleted(ctx, alice.ID, "auto-1", true))

		clk.Advance(time.Minute)
		require.NoError(t, s.HAEAutomations().RecordCompleted(ctx, alice.ID, "auto-1", false))

		got, err := s.HAEAutomations().List(ctx, alice.ID)
		require.NoError(t, err)
		require.Equal(t, []store.HAEAutomation{{
			ID:              "auto-1",
			Name:            "Verve metrics",
			LastRequestAt:   haeMillis(haeTime),
			LastCompletedAt: haeMillis(haeTime.Add(2 * time.Minute)),
			LastDataAt:      haeMillis(haeTime.Add(time.Minute)),
		}}, got)
	})

	// Given a completion of an automation without row, then it creates none.
	t.Run("RecordCompletedOfAnUnknownAutomationCreatesNoRow", func(t *testing.T) {
		t.Parallel()

		s := newStore(t, clock.NewFake(haeTime))
		ctx := t.Context()
		alice := mustCreateUser(ctx, t, s.Users(), newUser("alice", ""))

		require.NoError(t, s.HAEAutomations().RecordCompleted(ctx, alice.ID, "auto-1", true))

		got, err := s.HAEAutomations().List(ctx, alice.ID)
		require.NoError(t, err)
		require.Empty(t, got)
	})

	// Given automations of two users, then List returns the automations of the user only, newest
	// request first, and an empty list for a user without automation. The same id of two users is two
	// rows.
	t.Run("ListReturnsTheAutomationsOfTheUserNewestRequestFirst", func(t *testing.T) {
		t.Parallel()

		clk := clock.NewFake(haeTime)
		s := newStore(t, clk)
		ctx := t.Context()
		alice := mustCreateUser(ctx, t, s.Users(), newUser("alice", ""))
		bob := mustCreateUser(ctx, t, s.Users(), newUser("bob", ""))
		carol := mustCreateUser(ctx, t, s.Users(), newUser("carol", ""))

		require.NoError(t, s.HAEAutomations().RecordRequest(ctx, alice.ID, "old", "Old"))
		clk.Advance(time.Minute)
		require.NoError(t, s.HAEAutomations().RecordRequest(ctx, bob.ID, "old", "Bob"))
		clk.Advance(time.Minute)
		require.NoError(t, s.HAEAutomations().RecordRequest(ctx, alice.ID, "new", "New"))

		got, err := s.HAEAutomations().List(ctx, alice.ID)
		require.NoError(t, err)
		require.Equal(t, []string{"new", "old"}, haeIDs(got))
		require.Equal(t, "Old", got[1].Name)

		got, err = s.HAEAutomations().List(ctx, bob.ID)
		require.NoError(t, err)
		require.Equal(t, []string{"old"}, haeIDs(got))
		require.Equal(t, "Bob", got[0].Name)

		got, err = s.HAEAutomations().List(ctx, carol.ID)
		require.NoError(t, err)
		require.Empty(t, got)
	})

	// Given an automation, then Delete removes it and a later RecordRequest creates it again, without
	// the times of completion. Given an id that the user does not have, also one of another user, then
	// Delete returns store.ErrNotFound and removes nothing.
	t.Run("DeleteForgetsTheAutomationOfTheUser", func(t *testing.T) {
		t.Parallel()

		clk := clock.NewFake(haeTime)
		s := newStore(t, clk)
		ctx := t.Context()
		alice := mustCreateUser(ctx, t, s.Users(), newUser("alice", ""))
		bob := mustCreateUser(ctx, t, s.Users(), newUser("bob", ""))

		require.NoError(t, s.HAEAutomations().RecordRequest(ctx, alice.ID, "auto-1", "Verve metrics"))
		require.NoError(t, s.HAEAutomations().RecordCompleted(ctx, alice.ID, "auto-1", true))

		require.ErrorIs(t, s.HAEAutomations().Delete(ctx, bob.ID, "auto-1"), store.ErrNotFound)
		require.ErrorIs(t, s.HAEAutomations().Delete(ctx, alice.ID, "other"), store.ErrNotFound)

		got, err := s.HAEAutomations().List(ctx, alice.ID)
		require.NoError(t, err)
		require.Equal(t, []string{"auto-1"}, haeIDs(got))

		require.NoError(t, s.HAEAutomations().Delete(ctx, alice.ID, "auto-1"))

		got, err = s.HAEAutomations().List(ctx, alice.ID)
		require.NoError(t, err)
		require.Empty(t, got)

		clk.Advance(time.Hour)
		require.NoError(t, s.HAEAutomations().RecordRequest(ctx, alice.ID, "auto-1", "Verve metrics"))

		got, err = s.HAEAutomations().List(ctx, alice.ID)
		require.NoError(t, err)
		require.Equal(t, []store.HAEAutomation{{
			ID: "auto-1", Name: "Verve metrics", LastRequestAt: haeMillis(haeTime.Add(time.Hour)),
		}}, got)
	})

	// Given a user id that no account has, then RecordRequest returns store.ErrNotFound.
	t.Run("RecordRequestOfAMissingUserReturnsErrNotFound", func(t *testing.T) {
		t.Parallel()

		s := newStore(t, clock.NewFake(haeTime))

		err := s.HAEAutomations().RecordRequest(t.Context(), 42, "auto-1", "Verve metrics")
		require.ErrorIs(t, err, store.ErrNotFound)
	})

	// Given a request recorded through the repositories of WithTx, when the transaction rolls back,
	// then the user has no automation.
	t.Run("RolledBackTransactionLeavesNoAutomation", func(t *testing.T) {
		t.Parallel()

		s := newStore(t, clock.NewFake(haeTime))
		ctx := t.Context()
		alice := mustCreateUser(ctx, t, s.Users(), newUser("alice", ""))
		errRollback := errors.New("roll back")

		err := s.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
			require.NoError(t, tx.HAEAutomations().RecordRequest(ctx, alice.ID, "auto-1", "Verve metrics"))

			return errRollback
		})
		require.ErrorIs(t, err, errRollback)

		got, err := s.HAEAutomations().List(ctx, alice.ID)
		require.NoError(t, err)
		require.Empty(t, got)
	})
}

// haeIDs returns the ids of automations, in order.
func haeIDs(automations []store.HAEAutomation) []string {
	ids := make([]string, 0, len(automations))
	for _, a := range automations {
		ids = append(ids, a.ID)
	}

	return ids
}
