package app

import (
	"errors"
	"fmt"

	"github.com/klauspost/compress/zstd"

	"github.com/gauthier-se/verve/internal/aggregate"
	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/deletion"
	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/store"
	"github.com/gauthier-se/verve/internal/workouts"
	"github.com/gauthier-se/verve/internal/workouts/route"
)

// routeDecoderMaxMemory bounds the memory of decoding a route: route.MaxPoints points of 8 columns
// of varints of at most 10 bytes, with their bitmaps, fit in it.
const routeDecoderMaxMemory = 128 << 20

// ingestion holds what the imports, the merges of sources and the deletions need: the inbox of the
// pushes, the files of the incomplete uploads, which complete into the inbox, the pipeline, the
// merger and the deleter.
type ingestion struct {
	// catalog is the metric type catalog of the pipeline, which the Health Auto Export adapter also
	// maps the names of the app with.
	catalog *catalog.Catalog
	// activities is the activity type catalog of the pipeline, which the API also groups duplicate
	// workouts with.
	activities *catalog.Activities
	inbox      *ingest.Inbox
	uploads    *ingest.Uploads
	pipeline   *ingest.Pipeline
	merger     *ingest.Merger
	deleter    *deletion.Deleter
	enc        *zstd.Encoder
	dec        *zstd.Decoder
}

// newIngestion returns the ingestion of st, whose metric types are those of shipped, with the
// inbox of the directory inboxDir, the uploads of the directory uploadsDir and batches of batchSize
// records, ingest.DefaultBatchSize when 0. Close releases its codec.
func newIngestion(st store.Store, shipped *catalog.Catalog, inboxDir, uploadsDir string, clk clock.Clock,
	batchSize int,
) (*ingestion, error) {
	activities, err := catalog.ShippedActivities()
	if err != nil {
		return nil, err
	}

	enc, err := zstd.NewWriter(nil)
	if err != nil {
		return nil, fmt.Errorf("create route encoder: %w", err)
	}

	dec, err := zstd.NewReader(nil, zstd.WithDecoderMaxMemory(routeDecoderMaxMemory))
	if err != nil {
		return nil, errors.Join(fmt.Errorf("create route decoder: %w", err), enc.Close())
	}

	// The recompute jobs are written without waking a worker: the pipeline runs before the worker
	// exists, and the worker of the import, the merge or the deletion claims again as soon as it
	// ends.
	recorder := aggregate.NewRecorder(nil)
	detector := workouts.NewDetector(activities)
	inbox := ingest.NewInbox(inboxDir, clk)

	return &ingestion{
		catalog:    shipped,
		activities: activities,
		inbox:      inbox,
		uploads:    ingest.NewUploads(uploadsDir, inbox, clk),
		pipeline: ingest.NewPipeline(ingest.Config{
			Store:       st,
			Catalog:     shipped,
			Activities:  activities,
			Codec:       route.NewCodec(enc, dec),
			BlockRules:  ingest.StoreBlockRules{},
			DirtyRanges: recorder,
			Duplicates:  detector,
			BatchSize:   batchSize,
		}),
		merger: ingest.NewMerger(ingest.MergeConfig{
			Store:       st,
			DirtyRanges: recorder,
			Duplicates:  detector,
			Recompute:   recorder,
		}),
		deleter: deletion.NewDeleter(deletion.Config{
			Store:       st,
			DirtyRanges: recorder,
			Duplicates:  detector,
		}),
		enc: enc,
		dec: dec,
	}, nil
}

// Close releases the codec of the routes.
func (i *ingestion) Close() error {
	i.dec.Close()

	return i.enc.Close()
}
