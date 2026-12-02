package sqlite

import (
	"context"
	"fmt"

	"github.com/gauthier-se/verve/internal/clock"
	"github.com/gauthier-se/verve/internal/store"
	"github.com/gauthier-se/verve/internal/store/sqlite/sqlcgen"
)

// haeAutomations implements store.HAEAutomationsRepository.
type haeAutomations struct {
	q   queries
	clk clock.Clock
}

func (r haeAutomations) RecordRequest(ctx context.Context, userID int64, id, name string) error {
	err := r.q.write(ctx, func(q *sqlcgen.Queries) error {
		err := q.RecordHAEAutomationRequest(ctx, sqlcgen.RecordHAEAutomationRequestParams{
			UserID:        userID,
			AutomationID:  id,
			Name:          name,
			LastRequestAt: toMillis(r.clk.Now()),
		})

		// The only foreign key of an automation is its user.
		if isForeignKeyError(err) {
			return store.ErrNotFound
		}

		return err
	})
	if err != nil {
		return fmt.Errorf("record request of automation of user %d: %w", userID, err)
	}

	return nil
}

func (r haeAutomations) RecordCompleted(ctx context.Context, userID int64, id string, withData bool) error {
	at := nullMillis(r.clk.Now())

	err := r.q.write(ctx, func(q *sqlcgen.Queries) error {
		err := q.RecordHAEAutomationCompleted(ctx, sqlcgen.RecordHAEAutomationCompletedParams{
			LastCompletedAt: at, UserID: userID, AutomationID: id,
		})
		if err != nil || !withData {
			return err
		}

		return q.RecordHAEAutomationData(ctx, sqlcgen.RecordHAEAutomationDataParams{
			LastDataAt: at, UserID: userID, AutomationID: id,
		})
	})
	if err != nil {
		return fmt.Errorf("record completion of automation of user %d: %w", userID, err)
	}

	return nil
}

func (r haeAutomations) List(ctx context.Context, userID int64) ([]store.HAEAutomation, error) {
	rows, err := r.q.read().ListHAEAutomations(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list automations of user %d: %w", userID, err)
	}

	automations := make([]store.HAEAutomation, 0, len(rows))

	for _, row := range rows {
		automations = append(automations, store.HAEAutomation{
			ID:              row.AutomationID,
			Name:            row.Name,
			LastRequestAt:   fromMillis(row.LastRequestAt),
			LastCompletedAt: fromNullMillis(row.LastCompletedAt),
			LastDataAt:      fromNullMillis(row.LastDataAt),
		})
	}

	return automations, nil
}

func (r haeAutomations) Delete(ctx context.Context, userID int64, id string) error {
	err := r.q.write(ctx, func(q *sqlcgen.Queries) error {
		n, err := q.DeleteHAEAutomation(ctx, sqlcgen.DeleteHAEAutomationParams{UserID: userID, AutomationID: id})
		if err != nil {
			return err
		}

		if n == 0 {
			return store.ErrNotFound
		}

		return nil
	})
	if err != nil {
		return fmt.Errorf("delete automation of user %d: %w", userID, err)
	}

	return nil
}
