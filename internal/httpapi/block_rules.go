package httpapi

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"github.com/danielgtaylor/huma/v2"

	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/deletion"
	"github.com/gauthier-se/verve/internal/store"
)

// maxBlockRuleBodyBytes bounds the body of the creation of a block rule.
const maxBlockRuleBodyBytes = 4 * 1024

// BlockRule is a block rule as the API gives it (Deletion and block rules, Data and API notes).
type BlockRule struct {
	ID        int64            `json:"id" example:"5" doc:"The id of the rule."`
	Level     string           `json:"level" enum:"record,source,type,sourceAndType" example:"sourceAndType" doc:"What the rule matches: one sample or workout, every sample and workout of a source, every sample of a type, or the samples of a type from a source."`
	Source    *BlockRuleSource `json:"source,omitempty" doc:"The source that the rule matches, or the source of the record of a record rule, left out for a type rule."`
	Type      string           `json:"type,omitempty" example:"body_mass" doc:"The key of the metric type that the rule matches, for the type and source and type levels."`
	Record    *BlockedRecord   `json:"record,omitempty" doc:"The record that a record rule matches, left out for the other levels."`
	From      *time.Time       `json:"from,omitempty" doc:"The first start of the records that the rule matches, included, left out when the range is unbounded before."`
	To        *time.Time       `json:"to,omitempty" doc:"The end of the range on the start of the records that the rule matches, excluded, left out when the range is unbounded after."`
	Origin    string           `json:"origin" enum:"manual,deletion" example:"manual" doc:"Whether the rule was created on its own or by a deletion."`
	Blocked   int64            `json:"blocked" example:"12" doc:"The number of records that the rule dropped from imports since its creation."`
	CreatedAt time.Time        `json:"createdAt" doc:"When the rule was created."`
}

// BlockRuleSource is the source of a block rule.
type BlockRuleSource struct {
	ID          int64  `json:"id" example:"3" doc:"The id of the source."`
	DisplayName string `json:"displayName" example:"Ma montre" doc:"The name of the source shown to the user."`
}

// BlockedRecord is the record of a record rule. It holds the value of a sample, never logged.
type BlockedRecord struct {
	Kind     string    `json:"kind" enum:"sample,workout" example:"sample" doc:"Whether the record is a sample or a workout."`
	Start    time.Time `json:"start" doc:"The start of the record."`
	End      time.Time `json:"end" doc:"The end of the record."`
	Type     string    `json:"type,omitempty" example:"body_mass" doc:"The key of the metric type of a sample, left out for a workout."`
	Activity string    `json:"activity,omitempty" example:"running" doc:"The activity type of a workout, left out for a sample."`
	Value    *float64  `json:"value,omitempty" example:"150" doc:"The value of a quantity sample in the canonical unit of its type, left out for a category sample and a workout."`
}

// blockLevelName returns the name of level in the API (FR-4 of Deletion and block rules).
func blockLevelName(level store.BlockLevel) string {
	if level == store.BlockSourceAndType {
		return "sourceAndType"
	}

	return string(level)
}

// blockRulesOf returns rules, rules of userID, as the API gives them, with the names of their sources
// and the keys of their types read in repos.
func blockRulesOf(ctx context.Context, repos store.Repositories, userID int64, rules []store.BlockRule) ([]BlockRule, error) {
	names, err := sourceNames(ctx, repos, userID)
	if err != nil {
		return nil, err
	}

	metricTypes, err := repos.MetricTypes().List(ctx)
	if err != nil {
		return nil, fmt.Errorf("list metric types: %w", err)
	}

	types := make(map[int64]store.MetricType, len(metricTypes))
	for _, metricType := range metricTypes {
		types[metricType.ID] = metricType
	}

	out := make([]BlockRule, 0, len(rules))
	for _, rule := range rules {
		out = append(out, blockRuleOf(rule, names, types))
	}

	return out, nil
}

// blockRuleOf returns rule as the API gives it, with names the names of the sources of its user and
// types the metric types, by id.
func blockRuleOf(rule store.BlockRule, names map[int64]string, types map[int64]store.MetricType) BlockRule {
	out := BlockRule{
		ID:        rule.ID,
		Level:     blockLevelName(rule.Level),
		Origin:    string(rule.Origin),
		Blocked:   rule.Blocked,
		CreatedAt: rule.CreatedAt,
	}

	if rule.SourceID != 0 {
		out.Source = &BlockRuleSource{ID: rule.SourceID, DisplayName: names[rule.SourceID]}
	}

	if !rule.From.IsZero() {
		out.From = &rule.From
	}

	if !rule.To.IsZero() {
		out.To = &rule.To
	}

	if rec := rule.Record; rec != nil {
		record := &BlockedRecord{Kind: string(rec.Kind), Start: rec.Start, End: rec.End, Activity: rec.Activity}

		if metricType, ok := types[rule.TypeID]; ok {
			record.Type = metricType.Key

			if metricType.Kind == catalog.KindQuantity {
				record.Value = &rec.Value
			}
		}

		out.Record = record
	} else if rule.TypeID != 0 {
		out.Type = types[rule.TypeID].Key
	}

	return out
}

// listBlockRulesInput is the input of GET /api/v1/block-rules.
type listBlockRulesInput struct {
	PageParams
}

// listBlockRulesOutput is the response of GET /api/v1/block-rules.
type listBlockRulesOutput struct {
	Body Page[BlockRule]
}

// blockRuleBody is the body of POST /api/v1/block-rules.
type blockRuleBody struct {
	ScopeFields

	DeleteExisting bool `json:"deleteExisting,omitempty" doc:"Also deletes the existing data of the scope, as POST /api/v1/data/delete does, false by default."`
}

// createBlockRuleInput is the input of POST /api/v1/block-rules.
type createBlockRuleInput struct {
	Body blockRuleBody
}

// Resolve checks the scope of the body, so that Huma reports it with the other invalid fields.
func (in *createBlockRuleInput) Resolve(huma.Context) []error {
	return in.Body.Validate()
}

// blockRuleOutput is the response of POST /api/v1/block-rules.
type blockRuleOutput struct {
	Body BlockRule
}

// blockRuleInput is the input of DELETE /api/v1/block-rules/{id}.
type blockRuleInput struct {
	ID int64 `path:"id" doc:"The id of the rule."`
}

// registerBlockRules registers GET and POST /api/v1/block-rules and DELETE /api/v1/block-rules/{id},
// which list, create and remove the block rules of the user of the session, the changes through
// deleter.
func registerBlockRules(api huma.API, deps APIDeps, deleter *deletion.Deleter) {
	huma.Register(api, huma.Operation{
		OperationID: "list-block-rules",
		Method:      http.MethodGet,
		Path:        "/api/v1/block-rules",
		Summary:     "List the block rules",
		Description: "Returns the block rules of the current user, newest first by creation, with the number of " +
			"records that each dropped from imports since its creation. A record rule comes from a deletion of " +
			"records, one per record removed.",
		Tags:     []string{"Data"},
		Security: sessionSecurity(),
		Errors:   []int{http.StatusUnauthorized, http.StatusUnprocessableEntity},
	}, func(ctx context.Context, in *listBlockRulesInput) (*listBlockRulesOutput, error) {
		principal, err := requireUser(ctx)
		if err != nil {
			return nil, err
		}

		rules, next, err := listPage(in.PageParams, func(page store.PageRequest) ([]store.BlockRule, error) {
			return deps.Store.BlockRules().List(ctx, principal.UserID, page)
		}, store.BlockRule.Cursor)
		if err != nil {
			return nil, fmt.Errorf("list block rules: %w", err)
		}

		items, err := blockRulesOf(ctx, deps.Store, principal.UserID, rules)
		if err != nil {
			return nil, err
		}

		return &listBlockRulesOutput{Body: Page[BlockRule]{Items: items, NextCursor: next}}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "create-block-rule",
		Method:      http.MethodPost,
		Path:        "/api/v1/block-rules",
		Summary:     "Create a block rule",
		Description: "Creates a rule that drops from future imports what a scope matches, a source, a type or both " +
			"and a time range, and answers 201 with the rule, of origin `manual`. With `deleteExisting`, the " +
			"request also queues the job that removes the existing records of the scope, as POST " +
			"/api/v1/data/delete does. The scope is validated as one of POST /api/v1/data/delete, and a rule " +
			"equal to one that the user has answers 409 `block_rule_exists`. A body larger than 4 KiB answers 413.",
		Tags:          []string{"Data"},
		Security:      sessionSecurity(),
		MaxBodyBytes:  maxBlockRuleBodyBytes,
		DefaultStatus: http.StatusCreated,
		Errors: []int{
			http.StatusUnauthorized, http.StatusNotFound, http.StatusConflict, http.StatusRequestEntityTooLarge,
			http.StatusUnprocessableEntity,
		},
	}, func(ctx context.Context, in *createBlockRuleInput) (*blockRuleOutput, error) {
		principal, err := requireUser(ctx)
		if err != nil {
			return nil, err
		}

		scope, err := scopeOf(ctx, deps.Store, in.Body.ScopeFields)
		if err != nil {
			return nil, err
		}

		rule, err := deleter.CreateRule(ctx, principal.UserID, scope, in.Body.DeleteExisting)
		if err != nil {
			return nil, deletionError(err)
		}

		rules, err := blockRulesOf(ctx, deps.Store, principal.UserID, []store.BlockRule{rule})
		if err != nil {
			return nil, err
		}

		return &blockRuleOutput{Body: rules[0]}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "delete-block-rule",
		Method:      http.MethodDelete,
		Path:        "/api/v1/block-rules/{id}",
		Summary:     "Remove a block rule",
		Description: "Removes a block rule of the current user and answers 204. It restores nothing: what the rule " +
			"kept out comes back only with an import that contains it, such as an XML re-import. A rule of " +
			"another user answers 404.",
		Tags:          []string{"Data"},
		Security:      sessionSecurity(),
		DefaultStatus: http.StatusNoContent,
		Errors:        []int{http.StatusUnauthorized, http.StatusNotFound},
	}, func(ctx context.Context, in *blockRuleInput) (*struct{}, error) {
		principal, err := requireUser(ctx)
		if err != nil {
			return nil, err
		}

		if err := deleter.RemoveRule(ctx, principal.UserID, in.ID); err != nil {
			return nil, deletionError(err)
		}

		return &struct{}{}, nil
	})
}
