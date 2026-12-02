package healthautoexport

import (
	"context"
	"errors"
	"fmt"
	"iter"
	"os"

	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/jobs"
	"github.com/gauthier-se/verve/internal/preferences"
	"github.com/gauthier-se/verve/internal/store"
)

// KindImport is the job of a Health Auto Export push (Ingestion pipeline, Data and API notes).
const KindImport = "import.hae"

// JobDeps is what the import.hae job needs.
type JobDeps = ingest.ImportJobDeps

// Job returns the import.hae job of the import of importID of userID. Its serial key runs the
// imports of the user one at a time, in arrival order (FR-4 of Ingestion pipeline).
func Job(userID, importID int64) (store.NewJob, error) {
	return ingest.NewImportJob(KindImport, userID, ingest.JobPayload{ImportID: importID})
}

// Register adds the import.hae job to registry. The job runs the payload of the inbox file of its
// import through the pipeline, with the lifecycle of every import job (see ingest.RegisterImport):
// a payload that is not valid, or in export version 1, fails the import at once, with a fixed
// reason as its sample error message, and the batches committed before stay. So does an
// automation-aggregation that names no grouping, before any record. The client of the import is the
// one that its request recorded, whose aggregation gives the grouping of its points, which cat maps
// to its types, activities maps its workout names to their activity types, and the calendar
// groupings follow the time zone of the user.
func Register(registry *jobs.Registry, deps JobDeps, cat *catalog.Catalog, activities *catalog.Activities) {
	open := func(ctx context.Context, _ store.ImportsRepository, imp store.Import, f *os.File) (iter.Seq2[ingest.Record, error], error) {
		return openRecords(ctx, deps.Store.Preferences(), Options{Catalog: cat, Activities: activities}, imp, f)
	}

	ingest.RegisterImport(registry, KindImport, deps, open, ingest.OnCompleted(recordCompletion))
}

// openRecords opens the payload of f, the file of imp, and returns its records, decoded with the
// catalogs of opts, the grouping of the client of imp and the time zone of its user in prefs.
func openRecords(ctx context.Context, prefs store.PreferencesRepository, opts Options, imp store.Import,
	f *os.File,
) (iter.Seq2[ingest.Record, error], error) {
	grouping, err := ParseGrouping(imp.Client[clientAggregation])
	if err != nil {
		return nil, ingest.Reject(err.Error(), err)
	}

	loc, err := preferences.Location(ctx, prefs, imp.UserID)
	if err != nil {
		return nil, fmt.Errorf("read time zone: %w", err)
	}

	opts.Grouping, opts.Location = grouping, loc

	payload, err := Open(ctx, f, opts)
	if err != nil {
		return nil, reject(err)
	}

	return func(yield func(ingest.Record, error) bool) {
		for r, err := range payload.Records(ctx) {
			if !yield(r, reject(err)) || err != nil {
				return
			}
		}
	}, nil
}

// reject returns err as the error of a payload that fails as a whole when it is one, with its fixed
// reason, and err otherwise.
func reject(err error) error {
	switch {
	case errors.Is(err, ErrVersion1):
		// Its message would name the byte of the workout, which the reason leaves out.
		return ingest.Reject(ErrVersion1.Error(), err)
	case errors.Is(err, ErrInvalidPayload):
		return ingest.Reject(err.Error(), err)
	default:
		return err
	}
}

// recordCompletion sets the completion of the automation of imp, when its request had an
// automation-id: its completion time, and its data time when the import received at least one
// record (FR-13). It runs in the transaction that completes the import.
func recordCompletion(ctx context.Context, tx store.Repositories, imp store.Import) error {
	id, _ := AutomationOf(imp.Client)
	if id == "" {
		return nil
	}

	return tx.HAEAutomations().RecordCompleted(ctx, imp.UserID, id, imp.Report.Total.Received > 0)
}
