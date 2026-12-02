package healthautoexport_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/store"
)

// automationsOf returns the automations of the user of e.
func (e *jobEnv) automationsOf(t *testing.T) []store.HAEAutomation {
	t.Helper()

	got, err := e.store.HAEAutomations().List(t.Context(), e.user.ID)
	require.NoError(t, err)

	return got
}

// recordRequest does what the request of a push does for its automation, as acceptPush does.
func (e *jobEnv) recordRequest(t *testing.T, client map[string]string) {
	t.Helper()

	require.NoError(t, e.store.HAEAutomations().RecordRequest(t.Context(), e.user.ID,
		client["automationId"], client["automationName"]))
}

// Given the automation of a push, when its import completes having received at least one record,
// then the automation has lastCompletedAt and lastDataAt at the time of its end.
func TestImportJob_CompletesWithRecords_SetsTheCompletionAndDataTimes(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)
	e.recordRequest(t, appClient())
	e.push(t, fixture(t, "unsupported.json"), appClient())

	e.clk.Advance(time.Minute)
	e.tick(t.Context(), t)

	require.Equal(t, []store.HAEAutomation{{
		ID:              appClient()["automationId"],
		Name:            appClient()["automationName"],
		LastRequestAt:   jobTime,
		LastCompletedAt: jobTime.Add(time.Minute),
		LastDataAt:      jobTime.Add(time.Minute),
	}}, e.automationsOf(t))
}

// Given the automation of a push, when its import completes without any record, then only
// lastCompletedAt is set, and lastDataAt keeps the time of an earlier import with data.
func TestImportJob_CompletesWithoutRecords_SetsTheCompletionTimeOnly(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)

	e.recordRequest(t, appClient())
	e.push(t, []byte(`{"data": {"metrics": []}}`), appClient())

	e.clk.Advance(time.Minute)
	e.tick(t.Context(), t)

	got := e.automationsOf(t)
	require.Len(t, got, 1)
	require.Equal(t, jobTime.Add(time.Minute), got[0].LastCompletedAt)
	require.True(t, got[0].LastDataAt.IsZero(), "an import without record is not data")

	e.clk.Advance(time.Minute)
	e.recordRequest(t, appClient())
	e.push(t, fixture(t, "unsupported.json"), appClient())
	e.tick(t.Context(), t)

	e.clk.Advance(time.Minute)
	e.recordRequest(t, appClient())
	e.push(t, []byte(`{"data": {"metrics": []}}`), appClient())
	e.tick(t.Context(), t)

	got = e.automationsOf(t)
	require.Len(t, got, 1)
	require.Equal(t, jobTime.Add(3*time.Minute), got[0].LastCompletedAt)
	require.Equal(t, jobTime.Add(2*time.Minute), got[0].LastDataAt, "a locked iPhone leaves lastDataAt as it was")
}

// Given the automation of a push, when its import fails, then neither lastCompletedAt nor lastDataAt
// changes.
func TestImportJob_Fails_LeavesTheCompletionAndDataTimes(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)
	e.recordRequest(t, appClient())
	e.push(t, fixture(t, "version1.json"), appClient())

	e.clk.Advance(time.Minute)
	e.tick(t.Context(), t)

	got := e.automationsOf(t)
	require.Len(t, got, 1)
	require.Equal(t, jobTime, got[0].LastRequestAt)
	require.True(t, got[0].LastCompletedAt.IsZero())
	require.True(t, got[0].LastDataAt.IsZero())
}

// Given the automation of a push, when its import is cancelled after a batch, then neither
// lastCompletedAt nor lastDataAt changes.
func TestImportJob_Cancelled_LeavesTheCompletionAndDataTimes(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)
	e.recordRequest(t, appClient())
	_, queued := e.push(t, fixture(t, "unsupported.json"), appClient())

	e.hook.set(func(ctx context.Context, index int) error {
		if index != 1 {
			return nil
		}

		if err := e.store.Jobs().Cancel(ctx, queued.ID); err != nil {
			return err
		}

		// The heartbeat delivers the cancellation.
		<-ctx.Done()

		return nil
	})

	e.tick(t.Context(), t)

	require.Equal(t, store.JobCancelled, e.jobOf(t, queued.ID).Status)

	got := e.automationsOf(t)
	require.Len(t, got, 1)
	require.True(t, got[0].LastCompletedAt.IsZero())
	require.True(t, got[0].LastDataAt.IsZero())
}

// Given a push without automation-id, when its import completes, then no automation is created.
// Given an automation forgotten while its import ran, then the import completes and creates no row.
func TestImportJob_WithoutAutomationOrForgotten_CreatesNoRow(t *testing.T) {
	t.Parallel()

	e := newJobEnv(t)

	imp, _ := e.push(t, fixture(t, "unsupported.json"), map[string]string{"name": "Health Auto Export"})
	e.tick(t.Context(), t)
	require.Equal(t, store.ImportCompleted, e.importOf(t, imp.ID).Status)
	require.Empty(t, e.automationsOf(t))

	e.recordRequest(t, appClient())
	imp, _ = e.push(t, fixture(t, "unsupported.json"), appClient())
	require.NoError(t, e.store.HAEAutomations().Delete(t.Context(), e.user.ID, appClient()["automationId"]))

	e.tick(t.Context(), t)
	require.Equal(t, store.ImportCompleted, e.importOf(t, imp.ID).Status)
	require.Empty(t, e.automationsOf(t))
}
