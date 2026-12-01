package deletion_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/deletion"
	"github.com/gauthier-se/verve/internal/store"
)

// Given a rule created with its existing data deleted, whose job cannot be queued, then the creation
// fails, and neither the rule nor an audit event is stored: the rule, the job and the events are
// written in one transaction.
func TestCreateRule_DeleteExistingCreatesTheRuleAndQueuesTheJobInOneTransaction(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	env.seed(t)

	deleter := deletion.NewDeleter(deletion.Config{Store: env.store, Queue: failingQueue{}})

	_, err := deleter.CreateRule(t.Context(), env.user.ID, store.Scope{TypeID: env.weight.ID}, true)
	require.ErrorIs(t, err, errQueueRefused)
	require.Empty(t, env.rules(t))

	events, err := env.store.AuditEvents().List(t.Context(), store.AuditEventsFilter{}, store.PageRequest{Limit: 10})
	require.NoError(t, err)
	require.Empty(t, events)
}
