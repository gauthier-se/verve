package deletion

import (
	"context"
	"errors"
	"fmt"

	"github.com/gauthier-se/verve/internal/store"
)

// ErrRuleExists is returned when a user creates a block rule equal to one they have (Deletion and
// block rules, Data and API notes). Its text is the code of the problem that the API answers.
var ErrRuleExists = errors.New("block_rule_exists")

// CreateRule creates, in one transaction, the rule of userID that blocks what scope matches, of
// origin manual and of the level of scope with its time range (FR-5 of Deletion and block rules),
// and returns it. The remaining batches of an import that runs meanwhile read it.
//
// It returns store.ErrInvalid when scope is not valid, the errors of CheckScope for its source, and
// ErrRuleExists when userID has a rule equal to it, whatever its origin. Nothing changes then.
func (d *Deleter) CreateRule(ctx context.Context, userID int64, scope store.Scope) (store.BlockRule, error) {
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

		return nil
	})
	if err != nil {
		return store.BlockRule{}, fmt.Errorf("create block rule of user %d: %w", userID, err)
	}

	return created, nil
}
