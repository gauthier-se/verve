package httpapi

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"reflect"
	"time"

	"github.com/danielgtaylor/huma/v2"

	"github.com/gauthier-se/verve/internal/deletion"
	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/store"
)

// maxDataDeleteBodyBytes bounds the body of a deletion of data and of its preview: 5,000 ids of 16
// digits fit in it.
const maxDataDeleteBodyBytes = 128 * 1024

// ScopeFields are the members of a scope in a body (FR-1 and FR-4 of Deletion and block rules): a
// source, a type or both, and a time range on the start of the records. A deletion of data and a
// block rule take them, validated by Validate and resolved by scopeOf.
type ScopeFields struct {
	SourceID int64     `json:"sourceId,omitempty" minimum:"1" example:"3" doc:"The id of a source of the current user: the scope holds its records, those of its aliases included. With a source and no type, the scope also holds its workouts."`
	Type     string    `json:"type,omitempty" example:"body_mass" doc:"The key of a metric type: the scope holds its samples."`
	From     time.Time `json:"from,omitzero" example:"2019-01-01T00:00:00Z" doc:"The first start of the records of the scope, included, in RFC 3339. Left out, the range is unbounded before."`
	To       time.Time `json:"to,omitzero" example:"2022-01-01T00:00:00Z" doc:"The end of the range on the start of the records, excluded, in RFC 3339, after from. Left out, the range is unbounded after."`
}

// IsSet reports whether s holds a member of a scope.
func (s ScopeFields) IsSet() bool {
	return s.SourceID != 0 || s.Type != "" || !s.From.IsZero() || !s.To.IsZero()
}

// Validate returns the errors of s as a scope, for Huma to report with the other invalid fields: a
// scope without source and type, and a to that is not after from.
func (s ScopeFields) Validate() []error {
	var errs []error

	if s.SourceID == 0 && s.Type == "" {
		errs = append(errs, &huma.ErrorDetail{Message: "expected a source or a type", Location: "body"})
	}

	if !s.From.IsZero() && !s.To.IsZero() && !s.To.After(s.From) {
		errs = append(errs, &huma.ErrorDetail{Message: "expected a time after from", Location: "body.to", Value: s.To})
	}

	return errs
}

// scopeOf returns the scope of s, a scope that Validate passes, its type found by key in repos and its
// bounds in UTC at the millisecond precision of stored times. An unknown type key answers 404, and a
// range that its millisecond precision empties 422, as Validate answers a to that is not after from.
// The source is checked by deletion.CheckScope, in the transaction of the change.
func scopeOf(ctx context.Context, repos store.Repositories, s ScopeFields) (store.Scope, error) {
	scope := store.Scope{SourceID: s.SourceID, From: storedTime(s.From), To: storedTime(s.To)}

	if s.Type != "" {
		metricType, err := repos.MetricTypes().GetByKey(ctx, s.Type)
		if errors.Is(err, store.ErrNotFound) {
			return store.Scope{}, huma.NewError(http.StatusNotFound, "")
		}

		if err != nil {
			return store.Scope{}, fmt.Errorf("get metric type: %w", err)
		}

		scope.TypeID = metricType.ID
	}

	if !scope.Valid() {
		return store.Scope{}, huma.NewError(http.StatusUnprocessableEntity, "", &huma.ErrorDetail{
			Message: "expected a time after from, at the millisecond", Location: "body.to", Value: s.To,
		})
	}

	return scope, nil
}

// storedTime returns t in UTC at the millisecond precision of stored times, the zero time staying
// zero.
func storedTime(t time.Time) time.Time {
	if t.IsZero() {
		return t
	}

	return t.UTC().Truncate(time.Millisecond)
}

// dataDeletionBody is the body of POST /api/v1/data/delete and of its preview.
type dataDeletionBody struct {
	ScopeFields

	SampleIDs  []int64 `json:"sampleIds,omitempty" example:"[1042]" doc:"The ids of samples of the current user to delete, with workoutIds the ids of 1 to 5,000 records in total, an id listed twice counting once. An id that names no sample of the user is skipped."`
	WorkoutIDs []int64 `json:"workoutIds,omitempty" example:"[]" doc:"The ids of workouts of the current user to delete, each with its route. An id listed twice counts once, and an id that names no workout of the user is skipped."`
	Block      *bool   `json:"block,omitempty" default:"true" doc:"Blocks what the deletion removes from future imports, true by default: a record rule for each record removed, or the rule of the level of the scope with its time range. The preview ignores it."`
}

// dataDeletionInput is the input of POST /api/v1/data/delete and of its preview.
type dataDeletionInput struct {
	Body dataDeletionBody
}

// Resolve checks that the body holds exactly one target, so that Huma reports it with the other
// invalid fields: ids of 1 to 5,000 records, an id listed twice counting once, or a valid scope.
func (in *dataDeletionInput) Resolve(huma.Context) []error {
	body := in.Body
	records := deletion.Target{SampleIDs: body.SampleIDs, WorkoutIDs: body.WorkoutIDs}.Records()

	switch {
	case records > 0 && body.IsSet():
		return []error{&huma.ErrorDetail{Message: "expected ids or a scope, not both", Location: "body"}}
	case records > deletion.MaxRecords:
		return []error{&huma.ErrorDetail{
			Message: fmt.Sprintf("expected at most %d distinct ids", deletion.MaxRecords), Location: "body", Value: records,
		}}
	case records > 0:
		return nil
	case body.IsSet():
		return body.Validate()
	default:
		return []error{&huma.ErrorDetail{Message: "expected ids or a scope", Location: "body"}}
	}
}

// target returns the target of the body of in, its scope resolved in repos by scopeOf.
func (in *dataDeletionInput) target(ctx context.Context, repos store.Repositories) (deletion.Target, error) {
	if !in.Body.IsSet() {
		return deletion.Target{SampleIDs: in.Body.SampleIDs, WorkoutIDs: in.Body.WorkoutIDs}, nil
	}

	scope, err := scopeOf(ctx, repos, in.Body.ScopeFields)
	if err != nil {
		return deletion.Target{}, err
	}

	return deletion.Target{Scope: scope}, nil
}

// DeletionCounts is what a deletion removed, or what its scope matched.
type DeletionCounts struct {
	Samples  int64 `json:"samples" example:"1284" doc:"The number of samples."`
	Workouts int64 `json:"workouts" example:"0" doc:"The number of workouts."`
}

// DeletionPeriod is the period of the records of a preview.
type DeletionPeriod struct {
	Start time.Time `json:"start" doc:"The first start of the records, in UTC."`
	End   time.Time `json:"end" doc:"The last end of the records, in UTC."`
}

// DeletionPreview is what a deletion would remove now.
type DeletionPreview struct {
	DeletionCounts

	Period *DeletionPeriod `json:"period,omitempty" doc:"The first start and the last end of the records, left out when there is none."`
}

// dataDeletionOutput is the response of POST /api/v1/data/delete.
type dataDeletionOutput struct {
	Status int
	Body   DeletionCounts
}

// dataDeletionPreviewOutput is the response of POST /api/v1/data/delete/preview.
type dataDeletionPreviewOutput struct {
	Body DeletionPreview
}

// registerDataDeletion registers POST /api/v1/data/delete and POST /api/v1/data/delete/preview,
// which delete data of the user of the session through deleter, and preview a deletion.
func registerDataDeletion(api huma.API, deps APIDeps, deleter *deletion.Deleter) {
	errs := []int{
		http.StatusUnauthorized, http.StatusNotFound, http.StatusConflict, http.StatusRequestEntityTooLarge,
		http.StatusUnprocessableEntity,
	}

	huma.Register(api, huma.Operation{
		OperationID: "delete-data",
		Method:      http.MethodPost,
		Path:        "/api/v1/data/delete",
		Summary:     "Delete data",
		Description: "Deletes samples and workouts of the current user, one of two targets. With `sampleIds` and " +
			"`workoutIds`, 1 to 5,000 ids in total, the records are removed in the request, a workout with its " +
			"route, and it answers 200 with what it removed, an id that names no record of the user skipped. With " +
			"a scope, a source, a type or both and a time range, it queues the job that removes the records of the " +
			"scope, which waits for the imports of the user, and answers 202 with what the scope matched then. With " +
			"`block`, true by default, the deletion blocks what it removes from future imports. A body with both " +
			"targets or neither answers 422, an unknown type or a source of another user 404, a source in a merge " +
			"in progress 409 `merge_in_progress`, and a body larger than 128 KiB 413.",
		Tags:          []string{"Data"},
		Security:      sessionSecurity(),
		MaxBodyBytes:  maxDataDeleteBodyBytes,
		DefaultStatus: http.StatusOK,
		Responses: map[string]*huma.Response{
			"202": {
				Description: "The job of the scope is queued: the counts are those that the scope matched.",
				Content: map[string]*huma.MediaType{
					"application/json": {Schema: api.OpenAPI().Components.Schemas.Schema(reflect.TypeFor[DeletionCounts](), true, "")},
				},
			},
		},
		Errors: errs,
	}, func(ctx context.Context, in *dataDeletionInput) (*dataDeletionOutput, error) {
		principal, err := requireUser(ctx)
		if err != nil {
			return nil, err
		}

		target, err := in.target(ctx, deps.Store)
		if err != nil {
			return nil, err
		}

		counts, err := deleter.Delete(ctx, principal.UserID, target, in.Body.Block == nil || *in.Body.Block)
		if err != nil {
			return nil, deletionError(err)
		}

		out := &dataDeletionOutput{
			Status: http.StatusOK,
			Body:   DeletionCounts{Samples: counts.Samples, Workouts: counts.Workouts},
		}
		if target.IsScope() {
			out.Status = http.StatusAccepted
		}

		return out, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "preview-data-deletion",
		Method:      http.MethodPost,
		Path:        "/api/v1/data/delete/preview",
		Summary:     "Preview a deletion of data",
		Description: "Answers what POST /api/v1/data/delete would remove now for the same body, with the period of " +
			"those records, and changes nothing. It ignores `block`, and answers the errors of a deletion.",
		Tags:         []string{"Data"},
		Security:     sessionSecurity(),
		MaxBodyBytes: maxDataDeleteBodyBytes,
		Errors:       errs,
	}, func(ctx context.Context, in *dataDeletionInput) (*dataDeletionPreviewOutput, error) {
		principal, err := requireUser(ctx)
		if err != nil {
			return nil, err
		}

		target, err := in.target(ctx, deps.Store)
		if err != nil {
			return nil, err
		}

		preview, err := deleter.Preview(ctx, principal.UserID, target)
		if err != nil {
			return nil, deletionError(err)
		}

		out := &dataDeletionPreviewOutput{Body: DeletionPreview{
			DeletionCounts: DeletionCounts{Samples: preview.Samples, Workouts: preview.Workouts},
		}}
		if !preview.Start.IsZero() {
			out.Body.Period = &DeletionPeriod{Start: preview.Start, End: preview.End}
		}

		return out, nil
	})
}

// deletionError returns the problem of err, an error of a deletion, of its preview or of the creation
// of a rule, of a scope that the body validation passed: 409 merge_in_progress for a source in a
// merge, 409 block_rule_exists for a rule equal to one that the user has, and 404 for a source that
// the user does not have. Any other error is a server error.
func deletionError(err error) error {
	switch {
	case errors.Is(err, deletion.ErrRuleExists):
		return codedProblem(http.StatusConflict, deletion.ErrRuleExists)
	case errors.Is(err, ingest.ErrMergeInProgress):
		return codedProblem(http.StatusConflict, ingest.ErrMergeInProgress)
	case errors.Is(err, store.ErrNotFound):
		return huma.NewError(http.StatusNotFound, "")
	default:
		return err
	}
}
