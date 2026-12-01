package deletion_test

import (
	"context"
	"errors"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/deletion"
	"github.com/gauthier-se/verve/internal/store"
)

// errAuditRefused is the error of the audit log of auditFailingStore.
var errAuditRefused = errors.New("audit log refused")

// auditFailingStore is a store whose transactions cannot append to the audit log.
type auditFailingStore struct {
	store.Store
}

func (s auditFailingStore) WithTx(ctx context.Context, fn func(ctx context.Context, tx store.Repositories) error) error {
	return s.Store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		return fn(ctx, auditFailingRepos{Repositories: tx})
	})
}

type auditFailingRepos struct {
	store.Repositories
}

func (r auditFailingRepos) AuditEvents() store.AuditEventsRepository {
	return auditFailingEvents{AuditEventsRepository: r.Repositories.AuditEvents()}
}

type auditFailingEvents struct {
	store.AuditEventsRepository
}

func (auditFailingEvents) Append(context.Context, store.NewAuditEvent) (store.AuditEvent, error) {
	return store.AuditEvent{}, errAuditRefused
}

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

// Given a rule whose block_rule.created cannot be recorded, then the creation fails and the rule is
// not stored: the rule and its event are written in one transaction.
func TestCreateRule_RecordsItsEventInTheTransactionOfTheRule(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)
	deleter := deletion.NewDeleter(deletion.Config{Store: auditFailingStore{Store: env.store}})

	_, err := deleter.CreateRule(t.Context(), env.user.ID, store.Scope{SourceID: env.app.ID, TypeID: env.weight.ID}, false)
	require.ErrorIs(t, err, errAuditRefused)
	require.Empty(t, env.rules(t))
}

// Given a rule whose block_rule.removed cannot be recorded, then the removal fails and the rule
// stays: the removal and its event are written in one transaction.
func TestRemoveRule_RecordsItsEventInTheTransactionOfTheRemoval(t *testing.T) {
	t.Parallel()

	env := newDeletionEnv(t)

	rule, err := deletion.NewDeleter(deletion.Config{Store: env.store}).CreateRule(t.Context(), env.user.ID, store.Scope{TypeID: env.weight.ID}, false)
	require.NoError(t, err)

	err = deletion.NewDeleter(deletion.Config{Store: auditFailingStore{Store: env.store}}).RemoveRule(t.Context(), env.user.ID, rule.ID)
	require.ErrorIs(t, err, errAuditRefused)
	require.Equal(t, []store.BlockRule{rule}, env.rules(t))
}
