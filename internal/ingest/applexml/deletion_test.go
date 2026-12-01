package applexml_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/deletion"
	"github.com/gauthier-se/verve/internal/store"
)

// weighIns returns the weigh-ins of the user, oldest first.
func (e *xmlJobEnv) weighIns(t *testing.T) []store.Sample {
	t.Helper()

	weight, err := e.store.MetricTypes().GetByKey(t.Context(), "body_mass")
	require.NoError(t, err)

	samples, err := e.store.Samples().List(t.Context(), e.user.ID, store.SamplesQuery{
		TypeID: weight.ID,
		From:   time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC),
		To:     time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC),
		Limit:  100,
	})
	require.NoError(t, err)

	return samples
}

// weighInRules returns the block rules of the user that a batch holding the weigh-in s reads.
func (e *xmlJobEnv) weighInRules(t *testing.T, s store.Sample) []store.BlockRule {
	t.Helper()

	rules, err := e.store.BlockRules().ListForBatch(t.Context(), e.user.ID, [][]byte{s.NaturalKey})
	require.NoError(t, err)

	return rules
}

// deleteWeighInAndImportAgain imports the fixture, deletes its weigh-in of 31 December 2025 with
// block, imports the fixture again, and returns the weigh-in, the report of the second import, the
// weigh-ins left and the rules of the weigh-in.
func deleteWeighInAndImportAgain(t *testing.T, block bool) (store.Sample, store.ImportReport, []store.Sample, []store.BlockRule) {
	t.Helper()

	e := newXMLJobEnv(t)
	data := fixtureZip(t)

	e.upload(t, data)
	e.tick(t.Context(), t)

	all := e.weighIns(t)
	require.Len(t, all, 6)

	deleted := all[1]
	require.Equal(t, time.Date(2025, 12, 31, 6, 0, 0, 0, time.UTC), deleted.Start)

	deleter := deletion.NewDeleter(deletion.Config{Store: e.store})

	counts, err := deleter.Delete(t.Context(), e.user.ID, deletion.Target{SampleIDs: []int64{deleted.ID}}, block)
	require.NoError(t, err)
	require.Equal(t, deletion.Counts{Samples: 1}, counts)
	require.Len(t, e.weighIns(t), 5)

	second, _ := e.upload(t, data)
	e.tick(t.Context(), t)

	got := e.importOf(t, second.ID)
	require.Equal(t, store.ImportCompleted, got.Status)

	return deleted, got.Report, e.weighIns(t), e.weighInRules(t, deleted)
}

// Given the fixture imported and a weigh-in deleted with block, when the same export is imported
// again, then the weigh-in is not stored and counts as blocked, under its type and in the total.
// The weigh-in has a record rule of origin deletion, of its natural key.
func TestXMLImportJob_DeletedWeighInWithBlock_IsBlockedByTheNextImport(t *testing.T) {
	t.Parallel()

	deleted, report, left, rules := deleteWeighInAndImportAgain(t, true)

	require.Len(t, rules, 1)
	require.Equal(t, store.BlockRecord, rules[0].Level)
	require.Equal(t, store.BlockDeletion, rules[0].Origin)
	require.Equal(t, deleted.NaturalKey, rules[0].Record.NaturalKey)
	require.Equal(t, int64(1), rules[0].Blocked, "the rule counts the weigh-in it dropped")

	require.Equal(t, store.ImportCounters{Received: 6, Duplicates: 5, Blocked: 1}, report.Types["body_mass"])
	require.Equal(t, int64(1), report.Total.Blocked)
	require.Zero(t, report.Total.Inserted)

	require.Len(t, left, 5)

	for _, s := range left {
		require.NotEqual(t, deleted.NaturalKey, s.NaturalKey, "the weigh-in stays deleted")
	}
}

// Given the fixture imported and a weigh-in deleted without block, when the same export is imported
// again, then the weigh-in is stored again, and nothing is blocked.
func TestXMLImportJob_DeletedWeighInWithoutBlock_IsRestoredByTheNextImport(t *testing.T) {
	t.Parallel()

	deleted, report, left, rules := deleteWeighInAndImportAgain(t, false)

	require.Empty(t, rules, "a deletion without block creates no rule")
	require.Equal(t, store.ImportCounters{Received: 6, Inserted: 1, Duplicates: 5}, report.Types["body_mass"])
	require.Zero(t, report.Total.Blocked)
	require.Equal(t, int64(1), report.Total.Inserted)

	require.Len(t, left, 6)

	restored := left[1]
	deleted.ID, deleted.ImportID = restored.ID, restored.ImportID
	require.Equal(t, deleted, restored, "the weigh-in is restored as it was")
}

// Given an import of the fixture stopped after its first 7 batches, before its weigh-ins, when the
// weigh-ins are deleted as a scope with block while it runs, then the batches it commits once it
// resumes read the rule of the scope: every weigh-in counts as blocked and none is stored. The job
// of the scope waits for the import, on the serial key of the imports of the user.
func TestXMLImportJob_ScopeDeletedWhileTheImportRuns_BlocksItsNextBatches(t *testing.T) {
	t.Parallel()

	e := newXMLJobEnv(t)
	imp, queued := e.upload(t, fixtureZip(t))

	stopped, stop := context.WithCancel(t.Context())
	e.pipeline.stopOnce(750, stop)
	e.tick(stopped, t)

	require.Equal(t, store.ImportRunning, e.importOf(t, imp.ID).Status)
	require.Empty(t, e.weighIns(t), "the weigh-ins come after the committed batches")

	weight, err := e.store.MetricTypes().GetByKey(t.Context(), "body_mass")
	require.NoError(t, err)

	counts, err := deletion.NewDeleter(deletion.Config{Store: e.store}).
		Delete(t.Context(), e.user.ID, deletion.Target{Scope: store.Scope{TypeID: weight.ID}}, true)
	require.NoError(t, err)
	require.Equal(t, deletion.Counts{}, counts)

	e.clk.Advance(2 * time.Minute)
	e.tick(t.Context(), t)

	got := e.importOf(t, imp.ID)
	require.Equal(t, store.ImportCompleted, got.Status)
	require.Equal(t, store.JobCompleted, e.jobOf(t, queued.ID).Status)
	require.Equal(t, store.ImportCounters{Received: 6, Blocked: 6}, got.Report.Types["body_mass"])
	require.Empty(t, e.weighIns(t))

	active, err := e.store.Jobs().ActiveJobs(t.Context(), queued.SerialKey)
	require.NoError(t, err)
	require.Len(t, active, 1)
	require.Equal(t, deletion.KindDelete, active[0].Kind)
}
