package sqlite

import (
	"cmp"
	"context"
	"fmt"
	"slices"

	"github.com/gauthier-se/verve/internal/store"
	"github.com/gauthier-se/verve/internal/store/sqlite/sqlcgen"
)

// idsPerQuery is the most ids that one query of a deletion of records binds, well below the limit of
// SQLite on the parameters of a statement.
const idsPerQuery = 1000

// idChunks returns ids sorted, each once, in chunks of at most idsPerQuery, so that an id listed
// twice, even in two chunks, is counted once.
func idChunks(ids []int64) [][]int64 {
	distinct := slices.Compact(slices.Sorted(slices.Values(ids)))

	return slices.Collect(slices.Chunk(distinct, idsPerQuery))
}

// extentOf returns the extent of count records whose first start and last end are firstStart and
// lastEnd in Unix milliseconds, the zero extent when count is 0.
func extentOf(count, firstStart, lastEnd int64) store.Extent {
	if count == 0 {
		return store.Extent{}
	}

	return store.Extent{Count: count, Start: fromMillis(firstStart), End: fromMillis(lastEnd)}
}

// widenExtent returns the extent of the records of a and of b, which have none in common.
func widenExtent(a, b store.Extent) store.Extent {
	switch {
	case a.Count == 0:
		return b
	case b.Count == 0:
		return a
	}

	start, end := a.Start, a.End
	if b.Start.Before(start) {
		start = b.Start
	}

	if b.End.After(end) {
		end = b.End
	}

	return store.Extent{Count: a.Count + b.Count, Start: start, End: end}
}

// DeleteByIDs removes the samples of each chunk of ids, then subtracts them from the data
// availability of each of their types and the count of each of their sources, once per type and once
// per source.
func (r samples) DeleteByIDs(ctx context.Context, userID int64, ids []int64) ([]store.Sample, error) {
	removed := []store.Sample{}

	err := r.q.write(ctx, func(q *sqlcgen.Queries) error {
		var rows []sqlcgen.Sample

		for _, chunk := range idChunks(ids) {
			deleted, err := q.DeleteUserSamplesByIDs(ctx, sqlcgen.DeleteUserSamplesByIDsParams{UserID: userID, Ids: chunk})
			if err != nil {
				return err
			}

			rows = append(rows, deleted...)
		}

		for _, row := range rows {
			removed = append(removed, sampleOf(row))
		}

		return subtractRemovedSamples(ctx, q, userID, rows)
	})
	if err != nil {
		return nil, fmt.Errorf("delete samples of user %d by ids: %w", userID, err)
	}

	slices.SortFunc(removed, func(a, b store.Sample) int { return cmp.Compare(a.ID, b.ID) })

	return removed, nil
}

func (r samples) ExtentOfIDs(ctx context.Context, userID int64, ids []int64) (store.Extent, error) {
	var extent store.Extent

	for _, chunk := range idChunks(ids) {
		row, err := r.q.read().ExtentOfUserSamplesByIDs(ctx, sqlcgen.ExtentOfUserSamplesByIDsParams{UserID: userID, Ids: chunk})
		if err != nil {
			return store.Extent{}, fmt.Errorf("measure samples of user %d by ids: %w", userID, err)
		}

		extent = widenExtent(extent, extentOf(row.Count, row.FirstStart, row.LastEnd))
	}

	return extent, nil
}

// ExtentOfScope reads the samples of scope through the index that DeleteByScope reads for its shape.
func (r samples) ExtentOfScope(ctx context.Context, userID int64, scope store.Scope) (store.Extent, error) {
	if !scope.Valid() {
		return store.Extent{}, fmt.Errorf("measure samples of user %d: scope %+v: %w", userID, scope, store.ErrInvalid)
	}

	fromAt, toAt := scopeMillis(scope)
	q := r.q.read()

	var (
		count, firstStart, lastEnd int64
		err                        error
	)

	switch {
	case scope.SourceID != 0 && scope.TypeID != 0:
		var row sqlcgen.ExtentOfUserSamplesOfSourceAndTypeRow

		row, err = q.ExtentOfUserSamplesOfSourceAndType(ctx, sqlcgen.ExtentOfUserSamplesOfSourceAndTypeParams{
			UserID: userID, SourceID: scope.SourceID, TypeID: scope.TypeID, FromAt: fromAt, ToAt: toAt,
		})
		count, firstStart, lastEnd = row.Count, row.FirstStart, row.LastEnd
	case scope.SourceID != 0:
		var row sqlcgen.ExtentOfUserSamplesOfSourceRow

		row, err = q.ExtentOfUserSamplesOfSource(ctx, sqlcgen.ExtentOfUserSamplesOfSourceParams{
			UserID: userID, SourceID: scope.SourceID, FromAt: fromAt, ToAt: toAt,
		})
		count, firstStart, lastEnd = row.Count, row.FirstStart, row.LastEnd
	default:
		var row sqlcgen.ExtentOfUserSamplesOfTypeRow

		row, err = q.ExtentOfUserSamplesOfType(ctx, sqlcgen.ExtentOfUserSamplesOfTypeParams{
			UserID: userID, TypeID: scope.TypeID, FromAt: fromAt, ToAt: toAt,
		})
		count, firstStart, lastEnd = row.Count, row.FirstStart, row.LastEnd
	}

	if err != nil {
		return store.Extent{}, fmt.Errorf("measure samples of user %d by scope: %w", userID, err)
	}

	return extentOf(count, firstStart, lastEnd), nil
}

func (r workouts) DeleteByIDs(ctx context.Context, userID int64, ids []int64) ([]store.Workout, error) {
	removed := []store.Workout{}

	err := r.q.write(ctx, func(q *sqlcgen.Queries) error {
		for _, chunk := range idChunks(ids) {
			rows, err := q.DeleteUserWorkoutsByIDs(ctx, sqlcgen.DeleteUserWorkoutsByIDsParams{UserID: userID, Ids: chunk})
			if err != nil {
				return err
			}

			deleted, err := workoutsOf(rows)
			if err != nil {
				return err
			}

			removed = append(removed, deleted...)
		}

		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("delete workouts of user %d by ids: %w", userID, err)
	}

	slices.SortFunc(removed, func(a, b store.Workout) int { return cmp.Compare(a.ID, b.ID) })

	return removed, nil
}

func (r workouts) ExtentOfIDs(ctx context.Context, userID int64, ids []int64) (store.Extent, error) {
	var extent store.Extent

	for _, chunk := range idChunks(ids) {
		row, err := r.q.read().ExtentOfUserWorkoutsByIDs(ctx, sqlcgen.ExtentOfUserWorkoutsByIDsParams{UserID: userID, Ids: chunk})
		if err != nil {
			return store.Extent{}, fmt.Errorf("measure workouts of user %d by ids: %w", userID, err)
		}

		extent = widenExtent(extent, extentOf(row.Count, row.FirstStart, row.LastEnd))
	}

	return extent, nil
}

func (r workouts) ExtentOfScope(ctx context.Context, userID int64, scope store.Scope) (store.Extent, error) {
	if !scope.Valid() {
		return store.Extent{}, fmt.Errorf("measure workouts of user %d: scope %+v: %w", userID, scope, store.ErrInvalid)
	}

	if !scope.MatchesWorkouts() {
		return store.Extent{}, nil
	}

	fromAt, toAt := scopeMillis(scope)

	row, err := r.q.read().ExtentOfUserWorkoutsOfSource(ctx, sqlcgen.ExtentOfUserWorkoutsOfSourceParams{
		UserID: userID, SourceID: scope.SourceID, FromAt: fromAt, ToAt: toAt,
	})
	if err != nil {
		return store.Extent{}, fmt.Errorf("measure workouts of user %d by scope: %w", userID, err)
	}

	return extentOf(row.Count, row.FirstStart, row.LastEnd), nil
}
