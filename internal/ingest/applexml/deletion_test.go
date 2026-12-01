package applexml_test

import (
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

// deleteWeighInAndImportAgain imports the fixture, deletes its weigh-in of 31 December 2025 with
// block, imports the fixture again, and returns the weigh-in, the report of the second import and
// the weigh-ins left.
func deleteWeighInAndImportAgain(t *testing.T, block bool) (store.Sample, store.ImportReport, []store.Sample) {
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

	return deleted, got.Report, e.weighIns(t)
}

// Given the fixture imported and a weigh-in deleted with block, when the same export is imported
// again, then the weigh-in is not stored and counts as blocked, under its type and in the total.
// The weigh-in has a record rule of origin deletion, of its natural key.
func TestXMLImportJob_DeletedWeighInWithBlock_IsBlockedByTheNextImport(t *testing.T) {
	t.Parallel()

	deleted, report, left := deleteWeighInAndImportAgain(t, true)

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

	deleted, report, left := deleteWeighInAndImportAgain(t, false)

	require.Equal(t, store.ImportCounters{Received: 6, Inserted: 1, Duplicates: 5}, report.Types["body_mass"])
	require.Zero(t, report.Total.Blocked)
	require.Equal(t, int64(1), report.Total.Inserted)

	require.Len(t, left, 6)

	restored := left[1]
	deleted.ID, deleted.ImportID = restored.ID, restored.ImportID
	require.Equal(t, deleted, restored, "the weigh-in is restored as it was")
}
