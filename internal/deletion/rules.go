package deletion

import (
	"context"
	"errors"
	"fmt"

	"github.com/gauthier-se/verve/internal/audit"
	"github.com/gauthier-se/verve/internal/store"
)

// ErrRuleExists is returned when a user creates a block rule equal to one they have (Deletion and
// block rules, Data and API notes). Its text is the code of the problem that the API answers.
var ErrRuleExists = errors.New("block_rule_exists")

// CreateRule creates, in one transaction, the rule of userID that blocks what scope matches, of
// origin manual and of the level of scope with its time range (FR-5 of Deletion and block rules),
// and returns it. The remaining batches of an import that runs meanwhile read it. With
// deleteExisting, the transaction also queues the job data.delete of scope, as a deletion of the
// scope does.
//
// The transaction records block_rule.created, with the client of ctx, then, with deleteExisting,
// data.deleted with "block": true and the counts that scope matched then (FR-10).
//
// It returns store.ErrInvalid when scope is not valid, the errors of CheckScope for its source, and
// ErrRuleExists when userID has a rule equal to it, whatever its origin. Nothing changes then.
func (d *Deleter) CreateRule(ctx context.Context, userID int64, scope store.Scope, deleteExisting bool) (store.BlockRule, error) {
	if !scope.Valid() {
		return store.BlockRule{}, fmt.Errorf("create block rule of user %d: scope %+v: %w", userID, scope, store.ErrInvalid)
	}

	var created store.BlockRule

	err := d.cfg.Store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		if err := CheckScope(ctx, tx, userID, scope); err != nil {
			return err
		}

		rule := ScopeRule(userID, scope, store.BlockManual)

		_, err := tx.BlockRules().FindEqual(ctx, rule)

		switch {
		case err == nil:
			return ErrRuleExists
		case !errors.Is(err, store.ErrNotFound):
			return fmt.Errorf("find equal block rule: %w", err)
		}

		created, err = tx.BlockRules().Create(ctx, rule)
		if err != nil {
			return fmt.Errorf("create block rule: %w", err)
		}

		if err := recordRuleChange(ctx, tx, audit.BlockRuleCreated, created); err != nil {
			return err
		}

		if !deleteExisting {
			return nil
		}

		// The deletion creates no rule of its own, since it would be equal to the one created here,
		// but its event says that what it removes is blocked.
		counts, err := d.deleteScope(ctx, tx, userID, scope, false)
		if err != nil {
			return err
		}

		return recordDeleted(ctx, tx, userID, Target{Scope: scope}, true, counts)
	})
	if err != nil {
		return store.BlockRule{}, fmt.Errorf("create block rule of user %d: %w", userID, err)
	}

	return created, nil
}

// RemoveRule removes the rule of userID whose id is id, in one transaction that records
// block_rule.removed with the client of ctx (FR-9 and FR-10 of Deletion and block rules). It
// restores nothing: what the rule kept out comes back only with an import that contains it. It
// returns store.ErrNotFound for a rule of another user or that does not exist, and changes nothing
// then.
func (d *Deleter) RemoveRule(ctx context.Context, userID, id int64) error {
	err := d.cfg.Store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		rule, err := tx.BlockRules().Get(ctx, userID, id)
		if err != nil {
			return fmt.Errorf("get block rule: %w", err)
		}

		if err := tx.BlockRules().Delete(ctx, userID, id); err != nil {
			return fmt.Errorf("delete block rule: %w", err)
		}

		return recordRuleChange(ctx, tx, audit.BlockRuleRemoved, rule)
	})
	if err != nil {
		return fmt.Errorf("remove block rule %d of user %d: %w", id, userID, err)
	}

	return nil
}

// recordRuleChange records through tx the event that event builds for rule, with its user as actor,
// naming its type by its key. A record rule is named by its id, level and origin only.
func recordRuleChange(ctx context.Context, tx store.Repositories, event func(int64, audit.BlockRule) audit.Event, rule store.BlockRule) error {
	named := audit.BlockRule{
		ID: rule.ID, Level: rule.Level, SourceID: rule.SourceID, From: rule.From, To: rule.To, Origin: rule.Origin,
	}

	if rule.Level != store.BlockRecord && rule.TypeID != 0 {
		key, err := typeKey(ctx, tx, rule.TypeID)
		if err != nil {
			return err
		}

		named.Type = key
	}

	if err := audit.Record(ctx, tx.AuditEvents(), event(rule.UserID, named)); err != nil {
		return fmt.Errorf("record block rule change: %w", err)
	}

	return nil
}

// typeKey returns the key of the metric type of typeID, read through repos.
func typeKey(ctx context.Context, repos store.Repositories, typeID int64) (string, error) {
	metricType, err := repos.MetricTypes().Get(ctx, typeID)
	if err != nil {
		return "", fmt.Errorf("get metric type: %w", err)
	}

	return metricType.Key, nil
}
