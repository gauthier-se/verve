package httpapi

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/danielgtaylor/huma/v2"

	"github.com/gauthier-se/verve/internal/store"
)

// HAEAutomation is the freshness of a Health Auto Export automation as the API gives it (FR-13 of
// Health Auto Export endpoint).
type HAEAutomation struct {
	ID              string     `json:"id" example:"0F3C6A2E-1B4D-4E7F-9A08-2C5D7E9F1A3B" doc:"The automation-id header of the requests of the automation."`
	Name            string     `json:"name" example:"Verve metrics" doc:"The automation-name header of its last request, empty when it had none."`
	LastRequestAt   time.Time  `json:"lastRequestAt" doc:"When the automation last sent a request."`
	LastCompletedAt *time.Time `json:"lastCompletedAt,omitempty" doc:"When the import of one of its requests last completed, left out until one does."`
	LastDataAt      *time.Time `json:"lastDataAt,omitempty" doc:"When the import of one of its requests that received at least one record last completed, left out until one does. An empty payload, as a locked iPhone sends, does not change it."`
}

// listHAEAutomationsOutput is the response of GET /api/v1/ingest/health-auto-export/automations.
type listHAEAutomationsOutput struct {
	Body struct {
		Items []HAEAutomation `json:"items" nullable:"false" doc:"The automations of the user, newest request first."`
	}
}

// deleteHAEAutomationInput is the input of DELETE /api/v1/ingest/health-auto-export/automations/{id}.
type deleteHAEAutomationInput struct {
	ID string `path:"id" doc:"The id of the automation, its automation-id header."`
}

// haeAutomationOf returns a as the API gives it.
func haeAutomationOf(a store.HAEAutomation) HAEAutomation {
	out := HAEAutomation{ID: a.ID, Name: a.Name, LastRequestAt: a.LastRequestAt}

	if !a.LastCompletedAt.IsZero() {
		out.LastCompletedAt = &a.LastCompletedAt
	}

	if !a.LastDataAt.IsZero() {
		out.LastDataAt = &a.LastDataAt
	}

	return out
}

// registerHAEAutomations registers GET /api/v1/ingest/health-auto-export/automations and DELETE
// /api/v1/ingest/health-auto-export/automations/{id}, which list and forget the automations of the
// user.
func registerHAEAutomations(api huma.API, deps APIDeps) {
	huma.Register(api, huma.Operation{
		OperationID: "list-health-auto-export-automations",
		Method:      http.MethodGet,
		Path:        "/api/v1/ingest/health-auto-export/automations",
		Summary:     "List the Health Auto Export automations",
		Description: "Returns the automations of the current user that sent a request, identified by the " +
			"`automation-id` header, newest request first, with their last request, their last completed " +
			"import and their last import that received at least one record. `lastDataAt` is apart from " +
			"`lastCompletedAt` because a locked iPhone sends empty payloads that complete. Accepts a session " +
			"or a token with the `read` scope.",
		Tags:     []string{"Ingestion"},
		Security: scopeSecurity(store.ScopeRead),
		Errors:   []int{http.StatusUnauthorized, http.StatusForbidden},
	}, func(ctx context.Context, _ *struct{}) (*listHAEAutomationsOutput, error) {
		principal, err := requireScope(ctx, store.ScopeRead)
		if err != nil {
			return nil, err
		}

		automations, err := deps.Store.HAEAutomations().List(ctx, principal.UserID)
		if err != nil {
			return nil, fmt.Errorf("list automations: %w", err)
		}

		out := &listHAEAutomationsOutput{}
		out.Body.Items = make([]HAEAutomation, 0, len(automations))

		for _, a := range automations {
			out.Body.Items = append(out.Body.Items, haeAutomationOf(a))
		}

		return out, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "delete-health-auto-export-automation",
		Method:      http.MethodDelete,
		Path:        "/api/v1/ingest/health-auto-export/automations/{id}",
		Summary:     "Forget a Health Auto Export automation",
		Description: "Forgets an automation of the current user that was removed from the app, so that it stops " +
			"looking stale, and answers 204. A later request of that automation creates it again. An id that the " +
			"user does not have answers 404 `not_found`.",
		Tags:          []string{"Ingestion"},
		Security:      sessionSecurity(),
		DefaultStatus: http.StatusNoContent,
		Errors:        []int{http.StatusUnauthorized, http.StatusNotFound},
	}, func(ctx context.Context, in *deleteHAEAutomationInput) (*struct{}, error) {
		principal, err := requireUser(ctx)
		if err != nil {
			return nil, err
		}

		err = deps.Store.HAEAutomations().Delete(ctx, principal.UserID, in.ID)
		if errors.Is(err, store.ErrNotFound) {
			return nil, huma.NewError(http.StatusNotFound, "")
		}

		if err != nil {
			return nil, fmt.Errorf("delete automation: %w", err)
		}

		return &struct{}{}, nil
	})
}
