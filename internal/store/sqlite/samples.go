package sqlite

import (
	"bytes"
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math"
	"slices"
	"time"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
	"github.com/gauthier-se/verve/internal/store/sqlite/sqlcgen"
)

// samples implements store.SamplesRepository.
type samples struct {
	q   queries
	clk clock.Clock
}

// Upsert checks the whole batch, its types and sources included, before its first write, so that
// a refused batch writes nothing even in a WithTx whose caller commits anyway. Updates never move
// the start or the source of a sample, so only inserts change the data availability and the source
// counts, written once per type and once per source.
func (r samples) Upsert(ctx context.Context, userID int64, batch []store.NewSample) (store.UpsertResult, error) {
	for i, sample := range batch {
		if err := checkSample(sample); err != nil {
			return store.UpsertResult{}, fmt.Errorf("upsert samples of user %d: sample %d: %w", userID, i, err)
		}
	}

	var result store.UpsertResult

	err := r.q.write(ctx, func(q *sqlcgen.Queries) error {
		if err := checkReferences(ctx, q, userID, batch); err != nil {
			return err
		}

		inserted := make(map[int64]sqlcgen.AddSampleStatsParams)
		bySource := make(map[int64]int64)

		for _, sample := range batch {
			outcome, err := upsertSample(ctx, q, userID, sample)
			if err != nil {
				return err
			}

			switch outcome {
			case sampleInserted:
				result.Inserted++

				inserted[sample.TypeID] = widenStats(inserted[sample.TypeID], userID, sample)
				bySource[sample.SourceID]++
			case sampleUpdated:
				result.Updated++
			case sampleDuplicate:
				result.Duplicates++
			}
		}

		for _, typeID := range slices.Sorted(maps.Keys(inserted)) {
			if err := q.AddSampleStats(ctx, inserted[typeID]); err != nil {
				return err
			}
		}

		for _, sourceID := range slices.Sorted(maps.Keys(bySource)) {
			err := q.AddSourceStats(ctx, sqlcgen.AddSourceStatsParams{UserID: userID, SourceID: sourceID, Count: bySource[sourceID]})
			if err != nil {
				return err
			}
		}

		return nil
	})
	if err != nil {
		return store.UpsertResult{}, fmt.Errorf("upsert samples of user %d: %w", userID, err)
	}

	return result, nil
}

func (r samples) Stats(ctx context.Context, userID int64) ([]store.SampleStats, error) {
	rows, err := r.q.read().ListUserSampleStats(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list sample stats of user %d: %w", userID, err)
	}

	stats := make([]store.SampleStats, 0, len(rows))
	for _, row := range rows {
		stats = append(stats, store.SampleStats{
			TypeID:  row.TypeID,
			FirstAt: fromMillis(row.FirstAt),
			LastAt:  fromMillis(row.LastAt),
			Count:   row.Count,
		})
	}

	return stats, nil
}

func (r samples) CountByUsers(ctx context.Context, userIDs []int64) (map[int64]int64, error) {
	counts := make(map[int64]int64, len(userIDs))
	if len(userIDs) == 0 {
		return counts, nil
	}

	rows, err := r.q.read().CountUsersSamples(ctx, userIDs)
	if err != nil {
		return nil, fmt.Errorf("count samples of %d users: %w", len(userIDs), err)
	}

	for _, row := range rows {
		counts[row.UserID] = row.Samples
	}

	return counts, nil
}

func (r samples) List(ctx context.Context, userID int64, query store.SamplesQuery) ([]store.Sample, error) {
	if query.Limit < 1 || !query.To.After(query.From) {
		return nil, fmt.Errorf("list samples of user %d: limit %d, from %s to %s: %w", userID, query.Limit,
			query.From, query.To, store.ErrInvalid)
	}

	rows, err := r.q.read().ListUserSamples(ctx, sqlcgen.ListUserSamplesParams{
		UserID:     userID,
		TypeID:     query.TypeID,
		FromAt:     toMillis(query.From),
		ToAt:       toMillis(query.To),
		AfterAt:    toMillis(query.After.At),
		AfterID:    query.After.ID,
		MaxSamples: int64(query.Limit),
	})
	if err != nil {
		return nil, fmt.Errorf("list samples of user %d: %w", userID, err)
	}

	list := make([]store.Sample, 0, len(rows))
	for _, row := range rows {
		list = append(list, sampleOf(row))
	}

	return list, nil
}

func (r samples) Count(ctx context.Context, userID, typeID int64, from, to time.Time) (int64, error) {
	if !to.After(from) {
		return 0, fmt.Errorf("count samples of user %d: from %s to %s: %w", userID, from, to, store.ErrInvalid)
	}

	count, err := r.q.read().CountUserSamples(ctx, sqlcgen.CountUserSamplesParams{
		UserID: userID, TypeID: typeID, FromAt: toMillis(from), ToAt: toMillis(to),
	})
	if err != nil {
		return 0, fmt.Errorf("count samples of user %d: %w", userID, err)
	}

	return count, nil
}

func (r samples) DeleteByUser(ctx context.Context, userID int64, limit int) (int64, error) {
	if limit < 1 {
		return 0, fmt.Errorf("delete samples of user %d: limit %d below 1: %w", userID, limit, store.ErrInvalid)
	}

	var deleted int64

	err := r.q.write(ctx, func(q *sqlcgen.Queries) error {
		var err error

		deleted, err = q.DeleteUserSamples(ctx, sqlcgen.DeleteUserSamplesParams{UserID: userID, BatchSize: int64(limit)})
		if err != nil || deleted == int64(limit) {
			return err
		}

		statsDeleted, err := q.DeleteUserSampleStats(ctx, sqlcgen.DeleteUserSampleStatsParams{
			UserID:    userID,
			BatchSize: int64(limit) - deleted,
		})
		deleted += statsDeleted

		if err != nil || deleted == int64(limit) {
			return err
		}

		countsDeleted, err := q.DeleteUserSourceStats(ctx, sqlcgen.DeleteUserSourceStatsParams{
			UserID:    userID,
			BatchSize: int64(limit) - deleted,
		})
		deleted += countsDeleted

		return err
	})
	if err != nil {
		return 0, fmt.Errorf("delete samples of user %d: %w", userID, err)
	}

	return deleted, nil
}

// DeleteByKey removes the data availability of the type of the sample with its last sample, and
// otherwise counts one sample less and narrows it to the samples left. The count of its source
// follows the same way.
func (r samples) DeleteByKey(ctx context.Context, userID int64, key []byte) (store.Sample, error) {
	var removed store.Sample

	err := r.q.write(ctx, func(q *sqlcgen.Queries) error {
		row, err := q.DeleteUserSampleByNaturalKey(ctx, sqlcgen.DeleteUserSampleByNaturalKeyParams{UserID: userID, NaturalKey: key})
		if errors.Is(err, sql.ErrNoRows) {
			return store.ErrNotFound
		}

		if err != nil {
			return err
		}

		removed = sampleOf(row)

		if err := subtractSourceStats(ctx, q, userID, row.SourceID, 1); err != nil {
			return err
		}

		return subtractSampleStats(ctx, q, userID, row.TypeID, 1)
	})
	if err != nil {
		return store.Sample{}, fmt.Errorf("delete sample of user %d by key: %w", userID, err)
	}

	return removed, nil
}

// DeleteByScope removes the samples of one batch with the query of the shape of scope, which takes
// them in the order of the index that it reads, from the cursor for a scope with a source, so that a
// batch never sorts every sample of a large scope, nor reads again the samples of the source that
// the previous batches went past. It then subtracts them from the data availability of each of their
// types and the count of each of their sources, once per type and once per source.
func (r samples) DeleteByScope(ctx context.Context, userID int64, scope store.Scope, after store.ScopeCursor, limit int) ([]store.Sample, store.ScopeCursor, error) {
	if limit < 1 || !scope.Valid() {
		return nil, store.ScopeCursor{}, fmt.Errorf("delete samples of user %d: limit %d, scope %+v: %w", userID, limit, scope, store.ErrInvalid)
	}

	var removed []store.Sample

	err := r.q.write(ctx, func(q *sqlcgen.Queries) error {
		rows, err := deleteSamplesOfScope(ctx, q, userID, scope, after, limit)
		if err != nil {
			return err
		}

		removed = make([]store.Sample, 0, len(rows))
		for _, row := range rows {
			removed = append(removed, sampleOf(row))
		}

		return subtractRemovedSamples(ctx, q, userID, rows)
	})
	if err != nil {
		return nil, store.ScopeCursor{}, fmt.Errorf("delete samples of user %d by scope: %w", userID, err)
	}

	slices.SortFunc(removed, func(a, b store.Sample) int { return cmp.Compare(a.ID, b.ID) })

	return removed, nextSamplesCursor(scope, after, removed), nil
}

// nextSamplesCursor returns the cursor of the batch of scope that follows the one that started at
// after and removed removed: that of the last removed sample by type then id, after when it removed
// none, and the zero cursor for a scope without source, which ignores cursors.
func nextSamplesCursor(scope store.Scope, after store.ScopeCursor, removed []store.Sample) store.ScopeCursor {
	if scope.SourceID == 0 {
		return store.ScopeCursor{}
	}

	for _, s := range removed {
		if compareCursors(store.ScopeCursor{TypeID: s.TypeID, ID: s.ID}, after) > 0 {
			after = store.ScopeCursor{TypeID: s.TypeID, ID: s.ID}
		}
	}

	return after
}

// compareCursors compares a and b by type, then id.
func compareCursors(a, b store.ScopeCursor) int {
	return cmp.Or(cmp.Compare(a.TypeID, b.TypeID), cmp.Compare(a.ID, b.ID))
}

// subtractRemovedSamples subtracts rows, removed samples of the user of userID, from the data
// availability of each of their types and the count of each of their sources, once per type and
// once per source.
func subtractRemovedSamples(ctx context.Context, q *sqlcgen.Queries, userID int64, rows []sqlcgen.Sample) error {
	byType := map[int64]int64{}
	bySource := map[int64]int64{}

	for _, row := range rows {
		byType[row.TypeID]++
		bySource[row.SourceID]++
	}

	for _, typeID := range slices.Sorted(maps.Keys(byType)) {
		if err := subtractSampleStats(ctx, q, userID, typeID, byType[typeID]); err != nil {
			return err
		}
	}

	for _, sourceID := range slices.Sorted(maps.Keys(bySource)) {
		if err := subtractSourceStats(ctx, q, userID, sourceID, bySource[sourceID]); err != nil {
			return err
		}
	}

	return nil
}

// deleteSamplesOfScope removes at most limit samples of userID that scope matches, through the index
// that its shape reads: on (user_id, source_id, type_id) from after for a scope with a source, and on
// (user_id, type_id, start_at) for a type alone.
func deleteSamplesOfScope(ctx context.Context, q *sqlcgen.Queries, userID int64, scope store.Scope, after store.ScopeCursor, limit int) ([]sqlcgen.Sample, error) {
	fromAt, toAt := scopeMillis(scope)

	switch {
	case scope.SourceID != 0 && scope.TypeID != 0:
		// The samples of one type come after a cursor of a smaller type, and none after one of a
		// larger type. A row value on the type would keep the planner from starting the index at the
		// id.
		afterID := after.ID

		switch {
		case after.TypeID > scope.TypeID:
			return nil, nil
		case after.TypeID < scope.TypeID:
			afterID = 0
		}

		return q.DeleteUserSamplesOfSourceAndType(ctx, sqlcgen.DeleteUserSamplesOfSourceAndTypeParams{
			UserID: userID, SourceID: scope.SourceID, TypeID: scope.TypeID, AfterID: afterID, FromAt: fromAt, ToAt: toAt, BatchSize: int64(limit),
		})
	case scope.SourceID != 0:
		return q.DeleteUserSamplesOfSource(ctx, sqlcgen.DeleteUserSamplesOfSourceParams{
			UserID: userID, SourceID: scope.SourceID, AfterTypeID: after.TypeID, AfterID: after.ID, FromAt: fromAt, ToAt: toAt, BatchSize: int64(limit),
		})
	default:
		return q.DeleteUserSamplesOfType(ctx, sqlcgen.DeleteUserSamplesOfTypeParams{
			UserID: userID, TypeID: scope.TypeID, FromAt: fromAt, ToAt: toAt, BatchSize: int64(limit),
		})
	}
}

// scopeMillis returns the range of scope in Unix milliseconds, an unbounded side taking the smallest
// or largest value.
func scopeMillis(scope store.Scope) (fromAt, toAt int64) {
	fromAt, toAt = math.MinInt64, math.MaxInt64

	if !scope.From.IsZero() {
		fromAt = toMillis(scope.From)
	}

	if !scope.To.IsZero() {
		toAt = toMillis(scope.To)
	}

	return fromAt, toAt
}

// sampleOutcome is what an upsert did with a sample.
type sampleOutcome int

const (
	sampleInserted sampleOutcome = iota
	sampleUpdated
	sampleDuplicate
)

// checkSample returns ErrInvalid when sample has a field that the store refuses, the references to
// its type and source aside.
func checkSample(sample store.NewSample) error {
	switch {
	case !sample.OnConflict.Known():
		return fmt.Errorf("conflict rule %q: %w", sample.OnConflict, store.ErrInvalid)
	case !sample.Origin.Known():
		return fmt.Errorf("origin %q: %w", sample.Origin, store.ErrInvalid)
	case len(sample.NaturalKey) == 0:
		return fmt.Errorf("empty natural key: %w", store.ErrInvalid)
	case toMillis(sample.End) < toMillis(sample.Start):
		return fmt.Errorf("end before start: %w", store.ErrInvalid)
	case sample.Metadata != nil && !isJSONObject(sample.Metadata):
		return fmt.Errorf("metadata is not a JSON object: %w", store.ErrInvalid)
	default:
		return nil
	}
}

// isJSONObject reports whether data is a valid JSON object.
func isJSONObject(data []byte) bool {
	return json.Valid(data) && bytes.HasPrefix(bytes.TrimSpace(data), []byte("{"))
}

// checkReferences returns ErrInvalid when a sample of batch has a type that does not exist or a
// source that the user of userID does not have. Each type and source is read once.
func checkReferences(ctx context.Context, q *sqlcgen.Queries, userID int64, batch []store.NewSample) error {
	types := make(map[int64]bool)
	sources := make(map[int64]bool)

	for _, sample := range batch {
		types[sample.TypeID] = true
		sources[sample.SourceID] = true
	}

	for typeID := range types {
		_, err := q.GetMetricType(ctx, typeID)
		if errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("type %d: %w", typeID, store.ErrInvalid)
		}

		if err != nil {
			return err
		}
	}

	for sourceID := range sources {
		_, err := q.GetUserSource(ctx, sqlcgen.GetUserSourceParams{UserID: userID, ID: sourceID})
		if errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("source %d: %w", sourceID, store.ErrInvalid)
		}

		if err != nil {
			return err
		}
	}

	return nil
}

// upsertSample inserts sample for the user of userID, or applies its rule to the stored sample of
// its natural key.
func upsertSample(ctx context.Context, q *sqlcgen.Queries, userID int64, sample store.NewSample) (sampleOutcome, error) {
	_, err := q.InsertSample(ctx, sqlcgen.InsertSampleParams{
		UserID:     userID,
		TypeID:     sample.TypeID,
		SourceID:   sample.SourceID,
		StartAt:    toMillis(sample.Start),
		EndAt:      toMillis(sample.End),
		UtcOffset:  int64(sample.UTCOffset),
		Value:      sample.Value,
		Min:        nullFloat(sample.Min),
		Max:        nullFloat(sample.Max),
		Category:   sample.Category,
		Origin:     string(sample.Origin),
		ImportID:   sample.ImportID,
		Uuid:       sample.UUID,
		NaturalKey: sample.NaturalKey,
		Metadata:   nullJSON(sample.Metadata),
	})
	if err == nil {
		return sampleInserted, nil
	}

	if !errors.Is(err, sql.ErrNoRows) {
		return 0, constraintError(err)
	}

	updated, err := applyConflictRule(ctx, q, userID, sample)
	if err != nil {
		return 0, err
	}

	if updated > 0 {
		return sampleUpdated, nil
	}

	return sampleDuplicate, nil
}

// applyConflictRule applies the rule of sample to the stored sample of its natural key, of the user
// of userID, and returns the number of samples it changed: 1 or 0.
func applyConflictRule(ctx context.Context, q *sqlcgen.Queries, userID int64, sample store.NewSample) (int64, error) {
	switch sample.OnConflict {
	case store.ConflictUpdateIfChanged:
		return q.UpdateSampleIfChanged(ctx, sqlcgen.UpdateSampleIfChangedParams{
			Value:      sample.Value,
			Min:        nullFloat(sample.Min),
			Max:        nullFloat(sample.Max),
			Category:   sample.Category,
			UserID:     userID,
			NaturalKey: sample.NaturalKey,
		})
	case store.ConflictReplace:
		return q.ReplaceSample(ctx, sqlcgen.ReplaceSampleParams{
			Value:      sample.Value,
			Min:        nullFloat(sample.Min),
			Max:        nullFloat(sample.Max),
			UserID:     userID,
			NaturalKey: sample.NaturalKey,
		})
	case store.ConflictIgnore:
	}

	return 0, nil
}

// widenStats returns stats, the data availability of the samples of a type inserted by a batch so
// far, with sample: its start, and its duration for the longest one.
func widenStats(stats sqlcgen.AddSampleStatsParams, userID int64, sample store.NewSample) sqlcgen.AddSampleStatsParams {
	start := toMillis(sample.Start)
	duration := toMillis(sample.End) - start

	if stats.Count == 0 {
		return sqlcgen.AddSampleStatsParams{UserID: userID, TypeID: sample.TypeID, FirstAt: start, LastAt: start, Count: 1, Longest: duration}
	}

	stats.FirstAt = min(stats.FirstAt, start)
	stats.LastAt = max(stats.LastAt, start)
	stats.Count++
	stats.Longest = max(stats.Longest, duration)

	return stats
}

func nullFloat(v *float64) sql.NullFloat64 {
	if v == nil {
		return sql.NullFloat64{}
	}

	return sql.NullFloat64{Float64: *v, Valid: true}
}

func fromNullFloat(v sql.NullFloat64) *float64 {
	if !v.Valid {
		return nil
	}

	return &v.Float64
}

func nullJSON(data json.RawMessage) sql.NullString {
	if data == nil {
		return sql.NullString{}
	}

	return sql.NullString{String: string(data), Valid: true}
}

func sampleOf(row sqlcgen.Sample) store.Sample {
	var metadata json.RawMessage
	if row.Metadata.Valid {
		metadata = json.RawMessage(row.Metadata.String)
	}

	return store.Sample{
		ID:         row.ID,
		UserID:     row.UserID,
		TypeID:     row.TypeID,
		SourceID:   row.SourceID,
		Start:      fromMillis(row.StartAt),
		End:        fromMillis(row.EndAt),
		UTCOffset:  int(row.UtcOffset),
		Value:      row.Value,
		Min:        fromNullFloat(row.Min),
		Max:        fromNullFloat(row.Max),
		Category:   row.Category,
		Origin:     store.Origin(row.Origin),
		ImportID:   row.ImportID,
		UUID:       row.Uuid,
		NaturalKey: row.NaturalKey,
		Metadata:   metadata,
	}
}

func (r samples) ListOverlapping(ctx context.Context, userID, typeID int64, from, to time.Time) ([]store.Sample, error) {
	if !to.After(from) {
		return nil, fmt.Errorf("list samples of user %d overlapping %s to %s: %w", userID, from, to, store.ErrInvalid)
	}

	rows, err := r.q.read().ListUserSamplesOverlapping(ctx, sqlcgen.ListUserSamplesOverlappingParams{
		UserID: userID,
		TypeID: typeID,
		FromAt: toMillis(from),
		ToAt:   toMillis(to),
	})
	if err != nil {
		return nil, fmt.Errorf("list samples of user %d overlapping %s to %s: %w", userID, from, to, err)
	}

	list := make([]store.Sample, 0, len(rows))
	for _, row := range rows {
		list = append(list, sampleOf(row))
	}

	return list, nil
}

func (r samples) SourcesOfType(ctx context.Context, userID, typeID int64) ([]int64, error) {
	ids, err := r.q.read().ListUserSourcesOfType(ctx, sqlcgen.ListUserSourcesOfTypeParams{UserID: userID, TypeID: typeID})
	if err != nil {
		return nil, fmt.Errorf("list sources of user %d with samples of type %d: %w", userID, typeID, err)
	}

	return ids, nil
}

func (r samples) TypesOfSource(ctx context.Context, userID, sourceID int64) ([]int64, error) {
	ids, err := r.q.read().ListUserTypesOfSource(ctx, sqlcgen.ListUserTypesOfSourceParams{UserID: userID, SourceID: sourceID})
	if err != nil {
		return nil, fmt.Errorf("list types of source %d of user %d: %w", sourceID, userID, err)
	}

	return ids, nil
}

// subtractSourceStats counts removed samples that left the source of sourceID of the user of userID,
// and removes its count once none is left.
func subtractSourceStats(ctx context.Context, q *sqlcgen.Queries, userID, sourceID, removed int64) error {
	gone, err := q.DeleteDrainedSourceStats(ctx, sqlcgen.DeleteDrainedSourceStatsParams{UserID: userID, SourceID: sourceID, Removed: removed})
	if err != nil || gone > 0 {
		return err
	}

	return q.SubtractSourceStats(ctx, sqlcgen.SubtractSourceStatsParams{Removed: removed, UserID: userID, SourceID: sourceID})
}

func (r samples) ListOfSource(ctx context.Context, userID, sourceID int64, limit int) ([]store.Sample, error) {
	if limit < 1 {
		return nil, fmt.Errorf("list samples of source %d of user %d: limit %d below 1: %w", sourceID, userID, limit, store.ErrInvalid)
	}

	rows, err := r.q.read().ListUserSamplesOfSource(ctx, sqlcgen.ListUserSamplesOfSourceParams{
		UserID:     userID,
		SourceID:   sourceID,
		MaxSamples: int64(limit),
	})
	if err != nil {
		return nil, fmt.Errorf("list samples of source %d of user %d: %w", sourceID, userID, err)
	}

	list := make([]store.Sample, 0, len(rows))
	for _, row := range rows {
		list = append(list, sampleOf(row))
	}

	return list, nil
}

// MoveSource tries the move of each sample first, which a stored key leaves undone, and removes the
// sample then. Every sample of moves leaves the source moved from, so its count drops by all of
// them, and the source moved to counts those that moved.
func (r samples) MoveSource(ctx context.Context, userID, fromID, toID int64, moves []store.Move) ([]store.Sample, error) {
	if slices.ContainsFunc(moves, func(m store.Move) bool { return len(m.NaturalKey) == 0 }) {
		return nil, fmt.Errorf("move samples of source %d of user %d: empty natural key: %w", fromID, userID, store.ErrInvalid)
	}

	var removed []store.Sample

	err := r.q.write(ctx, func(q *sqlcgen.Queries) error {
		if err := checkSource(ctx, q, userID, toID); err != nil {
			return err
		}

		for _, move := range moves {
			_, err := q.MoveUserSample(ctx, sqlcgen.MoveUserSampleParams{
				ToID: toID, NaturalKey: move.NaturalKey, UserID: userID, ID: move.ID, FromID: fromID,
			})
			if err == nil {
				continue
			}

			if !errors.Is(err, sql.ErrNoRows) {
				return err
			}

			row, err := q.DeleteUserSampleOfSource(ctx, sqlcgen.DeleteUserSampleOfSourceParams{UserID: userID, ID: move.ID, SourceID: fromID})
			if errors.Is(err, sql.ErrNoRows) {
				return fmt.Errorf("sample %d: %w", move.ID, store.ErrNotFound)
			}

			if err != nil {
				return err
			}

			if err := subtractSampleStats(ctx, q, userID, row.TypeID, 1); err != nil {
				return err
			}

			removed = append(removed, sampleOf(row))
		}

		if len(moves) == 0 {
			return nil
		}

		if moved := int64(len(moves) - len(removed)); moved > 0 {
			if err := q.AddSourceStats(ctx, sqlcgen.AddSourceStatsParams{UserID: userID, SourceID: toID, Count: moved}); err != nil {
				return err
			}
		}

		return subtractSourceStats(ctx, q, userID, fromID, int64(len(moves)))
	})
	if err != nil {
		return nil, fmt.Errorf("move samples of source %d of user %d to %d: %w", fromID, userID, toID, err)
	}

	return removed, nil
}

// checkSource returns ErrInvalid when the user of userID has no source of sourceID.
func checkSource(ctx context.Context, q *sqlcgen.Queries, userID, sourceID int64) error {
	_, err := q.GetUserSource(ctx, sqlcgen.GetUserSourceParams{UserID: userID, ID: sourceID})
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("source %d: %w", sourceID, store.ErrInvalid)
	}

	return err
}

// subtractSampleStats counts removed samples of the type of typeID of the user of userID, and
// removes its data availability once none is left.
func subtractSampleStats(ctx context.Context, q *sqlcgen.Queries, userID, typeID, removed int64) error {
	gone, err := q.DeleteDrainedSampleStats(ctx, sqlcgen.DeleteDrainedSampleStatsParams{UserID: userID, TypeID: typeID, Removed: removed})
	if err != nil || gone > 0 {
		return err
	}

	return q.SubtractSampleStats(ctx, sqlcgen.SubtractSampleStatsParams{Removed: removed, UserID: userID, TypeID: typeID})
}
