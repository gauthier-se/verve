package sqlite

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"maps"
	"math"
	"slices"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
	"github.com/gauthier-se/verve/internal/store/sqlite/sqlcgen"
)

// keysPerQuery is the most natural keys that one query of ListForBatch binds, well below the limit
// of SQLite on the parameters of a statement.
const keysPerQuery = 1000

// blockRules implements store.BlockRulesRepository.
type blockRules struct {
	q   queries
	clk clock.Clock
}

// Create leaves the checks of the level of the rule to the constraints of the table: each field
// that the rule lacks is NULL.
func (r blockRules) Create(ctx context.Context, rule store.BlockRule) (store.BlockRule, error) {
	params := sqlcgen.CreateBlockRuleParams{
		UserID:    rule.UserID,
		Level:     string(rule.Level),
		SourceID:  optionalID(rule.SourceID),
		TypeID:    optionalID(rule.TypeID),
		FromAt:    optionalMillis(rule.From),
		ToAt:      optionalMillis(rule.To),
		Origin:    string(rule.Origin),
		CreatedAt: toMillis(r.clk.Now()),
	}

	if rec := rule.Record; rec != nil {
		params.NaturalKey = rec.NaturalKey
		params.RecordKind = sql.NullString{String: string(rec.Kind), Valid: true}
		params.Activity = sql.NullString{String: rec.Activity, Valid: true}
		params.StartAt = nullMillis(rec.Start)
		params.EndAt = nullMillis(rec.End)
		params.Value = sql.NullFloat64{Float64: rec.Value, Valid: true}
		params.Category = sql.NullString{String: rec.Category, Valid: true}
		params.Uuid = sql.NullString{String: rec.UUID, Valid: true}
		params.RecordOrigin = sql.NullString{String: string(rec.Origin), Valid: true}
		params.PreAggregated = sql.NullInt64{Int64: sqliteBool(rec.PreAggregated), Valid: true}
	}

	var created sqlcgen.BlockRule

	err := r.q.write(ctx, func(q *sqlcgen.Queries) error {
		var err error

		created, err = q.CreateBlockRule(ctx, params)
		if isForeignKeyError(err) {
			return store.ErrInvalid
		}

		return constraintError(err)
	})
	if err != nil {
		return store.BlockRule{}, fmt.Errorf("create %s block rule of user %d: %w", rule.Level, rule.UserID, err)
	}

	return blockRuleOf(created), nil
}

func (r blockRules) FindEqual(ctx context.Context, rule store.BlockRule) (store.BlockRule, error) {
	found, err := findEqual(ctx, r.q.read(), rule, sql.NullInt64{})
	if err != nil {
		return store.BlockRule{}, fmt.Errorf("find %s block rule of user %d: %w", rule.Level, rule.UserID, err)
	}

	return blockRuleOf(found), nil
}

// findEqual returns the first rule of the user of rule equal to it, of a source other than outside
// when it is set, or store.ErrNotFound.
func findEqual(ctx context.Context, q *sqlcgen.Queries, rule store.BlockRule, outside sql.NullInt64) (sqlcgen.BlockRule, error) {
	var (
		found sqlcgen.BlockRule
		err   error
	)

	if rule.Level == store.BlockRecord && rule.Record != nil {
		found, err = q.FindBlockRuleByNaturalKey(ctx, sqlcgen.FindBlockRuleByNaturalKeyParams{
			UserID:          rule.UserID,
			NaturalKey:      rule.Record.NaturalKey,
			OutsideSourceID: outside,
		})
	} else {
		found, err = q.FindEqualScopeBlockRule(ctx, sqlcgen.FindEqualScopeBlockRuleParams{
			UserID:   rule.UserID,
			Level:    string(rule.Level),
			SourceID: optionalID(rule.SourceID),
			TypeID:   optionalID(rule.TypeID),
			FromAt:   optionalMillis(rule.From),
			ToAt:     optionalMillis(rule.To),
		})
	}

	if errors.Is(err, sql.ErrNoRows) {
		return sqlcgen.BlockRule{}, store.ErrNotFound
	}

	return found, err
}

// ListForBatch reads the record rules of the keys in chunks of keysPerQuery distinct keys. A batch
// reads them through the transaction of its WithTx, so that every chunk sees the same rules.
func (r blockRules) ListForBatch(ctx context.Context, userID int64, keys [][]byte) ([]store.BlockRule, error) {
	distinct := make(map[string][]byte, len(keys))
	for _, key := range keys {
		distinct[string(key)] = key
	}

	chunks := slices.Collect(slices.Chunk(slices.Collect(maps.Values(distinct)), keysPerQuery))

	rows, err := r.q.read().ListScopeBlockRules(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list block rules of a batch of user %d: %w", userID, err)
	}

	for _, chunk := range chunks {
		records, err := r.q.read().ListBlockRulesOfKeys(ctx, sqlcgen.ListBlockRulesOfKeysParams{UserID: userID, NaturalKeys: chunk})
		if err != nil {
			return nil, fmt.Errorf("list block rules of a batch of user %d: %w", userID, err)
		}

		rows = append(rows, records...)
	}

	slices.SortFunc(rows, func(a, b sqlcgen.BlockRule) int { return cmp.Compare(a.ID, b.ID) })

	return blockRulesOf(rows), nil
}

// AddBlocked adds the counts in id order, so that two batches never take the rows in another order.
func (r blockRules) AddBlocked(ctx context.Context, userID int64, counts map[int64]int64) error {
	if len(counts) == 0 {
		return nil
	}

	err := r.q.write(ctx, func(q *sqlcgen.Queries) error {
		for _, id := range slices.Sorted(maps.Keys(counts)) {
			updated, err := q.AddBlockRuleBlocked(ctx, sqlcgen.AddBlockRuleBlockedParams{Blocked: counts[id], UserID: userID, ID: id})
			if err != nil {
				return constraintError(err)
			}

			if updated == 0 {
				return fmt.Errorf("rule %d: %w", id, store.ErrNotFound)
			}
		}

		return nil
	})
	if err != nil {
		return fmt.Errorf("add blocked records to the block rules of user %d: %w", userID, err)
	}

	return nil
}

func (r blockRules) ListOfSource(ctx context.Context, userID, sourceID int64) ([]store.BlockRule, error) {
	rows, err := r.q.read().ListSourceBlockRules(ctx, sqlcgen.ListSourceBlockRulesParams{
		UserID:   userID,
		SourceID: optionalID(sourceID),
	})
	if err != nil {
		return nil, fmt.Errorf("list block rules of source %d of user %d: %w", sourceID, userID, err)
	}

	return blockRulesOf(rows), nil
}

// MoveSource checks the target and every move before its first write. Each rule then moves alone, in
// id order, so that a rule meets the rules moved before it as rules of the target.
func (r blockRules) MoveSource(ctx context.Context, userID, fromID, toID int64, moves []store.Move) error {
	keys := make(map[int64][]byte, len(moves))

	for _, move := range moves {
		if len(move.NaturalKey) == 0 {
			return fmt.Errorf("move block rules of source %d of user %d: rule %d: empty natural key: %w",
				fromID, userID, move.ID, store.ErrInvalid)
		}

		keys[move.ID] = move.NaturalKey
	}

	err := r.q.write(ctx, func(q *sqlcgen.Queries) error {
		if err := checkSource(ctx, q, userID, toID); err != nil {
			return err
		}

		rows, err := q.ListSourceBlockRules(ctx, sqlcgen.ListSourceBlockRulesParams{UserID: userID, SourceID: optionalID(fromID)})
		if err != nil {
			return err
		}

		if err := checkRuleMoves(rows, keys); err != nil {
			return err
		}

		for _, row := range rows {
			if key, ok := keys[row.ID]; ok {
				row.NaturalKey = key
			}

			if err := moveBlockRule(ctx, q, row, fromID, toID); err != nil {
				return err
			}
		}

		return nil
	})
	if err != nil {
		return fmt.Errorf("move block rules of source %d of user %d to %d: %w", fromID, userID, toID, err)
	}

	return nil
}

// checkRuleMoves returns store.ErrNotFound when keys, the new keys by rule id, names a rule that is
// not a record rule of rows.
func checkRuleMoves(rows []sqlcgen.BlockRule, keys map[int64][]byte) error {
	records := make(map[int64]bool, len(rows))

	for _, row := range rows {
		if row.Level == string(store.BlockRecord) {
			records[row.ID] = true
		}
	}

	for id := range keys {
		if !records[id] {
			return fmt.Errorf("record rule %d: %w", id, store.ErrNotFound)
		}
	}

	return nil
}

// moveBlockRule moves row, a rule of the source of fromID with its new key, to the source of toID,
// or removes it and adds its blocked count to the rule equal to it outside the source of fromID.
func moveBlockRule(ctx context.Context, q *sqlcgen.Queries, row sqlcgen.BlockRule, fromID, toID int64) error {
	moved := blockRuleOf(row)
	moved.SourceID = toID

	equal, err := findEqual(ctx, q, moved, optionalID(fromID))

	switch {
	case errors.Is(err, store.ErrNotFound):
		return q.MoveBlockRule(ctx, sqlcgen.MoveBlockRuleParams{
			SourceID: optionalID(toID), NaturalKey: row.NaturalKey, UserID: row.UserID, ID: row.ID,
		})
	case err != nil:
		return err
	}

	if row.Blocked > 0 {
		_, err := q.AddBlockRuleBlocked(ctx, sqlcgen.AddBlockRuleBlockedParams{Blocked: row.Blocked, UserID: row.UserID, ID: equal.ID})
		if err != nil {
			return err
		}
	}

	_, err = q.DeleteBlockRule(ctx, sqlcgen.DeleteBlockRuleParams{UserID: row.UserID, ID: row.ID})

	return err
}

func (r blockRules) List(ctx context.Context, userID int64, page store.PageRequest) ([]store.BlockRule, error) {
	if page.Limit < 1 {
		return nil, fmt.Errorf("list block rules of user %d: limit %d below 1: %w", userID, page.Limit, store.ErrInvalid)
	}

	// The position before every rule, so that the query always has one.
	params := sqlcgen.ListUserBlockRulesParams{
		UserID: userID, AfterAt: math.MaxInt64, AfterID: math.MaxInt64, MaxRules: int64(page.Limit),
	}

	if page.After != (store.Cursor{}) {
		params.AfterAt = toMillis(page.After.At)
		params.AfterID = page.After.ID
	}

	rows, err := r.q.read().ListUserBlockRules(ctx, params)
	if err != nil {
		return nil, fmt.Errorf("list block rules of user %d: %w", userID, err)
	}

	return blockRulesOf(rows), nil
}

func (r blockRules) Get(ctx context.Context, userID, id int64) (store.BlockRule, error) {
	row, err := r.q.read().GetBlockRule(ctx, sqlcgen.GetBlockRuleParams{UserID: userID, ID: id})
	if errors.Is(err, sql.ErrNoRows) {
		err = store.ErrNotFound
	}

	if err != nil {
		return store.BlockRule{}, fmt.Errorf("get block rule %d of user %d: %w", id, userID, err)
	}

	return blockRuleOf(row), nil
}

func (r blockRules) Delete(ctx context.Context, userID, id int64) error {
	err := r.q.write(ctx, func(q *sqlcgen.Queries) error {
		deleted, err := q.DeleteBlockRule(ctx, sqlcgen.DeleteBlockRuleParams{UserID: userID, ID: id})
		if err != nil {
			return err
		}

		if deleted == 0 {
			return store.ErrNotFound
		}

		return nil
	})
	if err != nil {
		return fmt.Errorf("delete block rule %d of user %d: %w", id, userID, err)
	}

	return nil
}

// optionalID returns id for a nullable reference, NULL when it is 0.
func optionalID(id int64) sql.NullInt64 {
	return sql.NullInt64{Int64: id, Valid: id != 0}
}

func blockRulesOf(rows []sqlcgen.BlockRule) []store.BlockRule {
	rules := make([]store.BlockRule, 0, len(rows))
	for _, row := range rows {
		rules = append(rules, blockRuleOf(row))
	}

	return rules
}

func blockRuleOf(row sqlcgen.BlockRule) store.BlockRule {
	rule := store.BlockRule{
		ID:        row.ID,
		UserID:    row.UserID,
		Level:     store.BlockLevel(row.Level),
		SourceID:  row.SourceID.Int64,
		TypeID:    row.TypeID.Int64,
		From:      fromNullMillis(row.FromAt),
		To:        fromNullMillis(row.ToAt),
		Origin:    store.BlockOrigin(row.Origin),
		Blocked:   row.Blocked,
		CreatedAt: fromMillis(row.CreatedAt),
	}

	if rule.Level == store.BlockRecord {
		rule.Record = &store.BlockedRecord{
			Kind:          store.RecordKind(row.RecordKind.String),
			NaturalKey:    row.NaturalKey,
			Activity:      row.Activity.String,
			Start:         fromNullMillis(row.StartAt),
			End:           fromNullMillis(row.EndAt),
			Value:         row.Value.Float64,
			Category:      row.Category.String,
			UUID:          row.Uuid.String,
			Origin:        store.Origin(row.RecordOrigin.String),
			PreAggregated: row.PreAggregated.Int64 == 1,
		}
	}

	return rule
}
