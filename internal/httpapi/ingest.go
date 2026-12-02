package httpapi

import (
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"strconv"
	"syscall"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humago"

	"github.com/gauthier-se/verve/internal/auth"
	"github.com/gauthier-se/verve/internal/ingest/healthautoexport"
	"github.com/gauthier-se/verve/internal/ingest/native"
	"github.com/gauthier-se/verve/internal/store"
)

// Inbox stores the bodies of pushes until their import no longer needs them, as *ingest.Inbox does.
type Inbox interface {
	// Write stores body durably and returns the name of its file. On failure it leaves no file, and
	// its error wraps syscall.ENOSPC when the disk is full.
	Write(ctx context.Context, body io.Reader) (name string, err error)
	// Remove removes the file of name.
	Remove(ctx context.Context, name string) error
}

// pushInput is the input of POST /api/v1/ingest. It has no Body field, so Huma reads no body:
// Resolve keeps the request, whose body the operation streams to the inbox once it is authorized.
type pushInput struct {
	request *http.Request
	writer  http.ResponseWriter
}

// Resolve keeps the request and its response writer.
func (in *pushInput) Resolve(ctx huma.Context) []error {
	in.request, in.writer = humago.Unwrap(ctx)

	return nil
}

// pushOutput is the response of POST /api/v1/ingest.
type pushOutput struct {
	Body Import
}

// registerIngest registers the push endpoints, which write the body of a push to deps.Inbox, then
// create its import and its job in deps.Store, in one transaction, with deps.Jobs: POST
// /api/v1/ingest for a native push, with the job import.native, and POST
// /api/v1/ingest/health-auto-export for a push of Health Auto Export, with the job import.hae.
func registerIngest(api huma.API, deps APIDeps) {
	registerHealthAutoExportPush(api, deps)

	huma.Register(api, huma.Operation{
		OperationID: "push-native",
		Method:      http.MethodPost,
		Path:        "/api/v1/ingest",
		Summary:     "Push data in the native format",
		Description: "Stores a payload of the native format `verve.ingest.v1` for processing, and answers 202 with " +
			"its queued import, which `GET /api/v1/imports/{id}` follows. A 202 means that the payload is safely " +
			"stored and will be processed. The request only checks the authentication and the size of the body, " +
			"bounded by `VERVE_MAX_INGEST_BODY`: a larger body answers 413. The import validates the payload, and " +
			"fails as a whole for a body that is not a payload of the format. A full disk answers 507: retry " +
			"later. Accepts a session or a token with the `ingest` scope.",
		Tags:          []string{"Ingestion"},
		Security:      scopeSecurity(store.ScopeIngest),
		DefaultStatus: http.StatusAccepted,
		Errors: []int{
			http.StatusUnauthorized, http.StatusForbidden, http.StatusRequestEntityTooLarge,
			http.StatusInsufficientStorage,
		},
		// Without a schema, so that Huma neither reads nor validates the body, which the operation streams.
		RequestBody: &huma.RequestBody{
			Description: "A payload of the format `verve.ingest.v1`, described in the specification of the " +
				"native format. It is validated by the import, not by the request.",
			Required: true,
			Content:  map[string]*huma.MediaType{"application/json": {}},
		},
	}, func(ctx context.Context, in *pushInput) (*pushOutput, error) {
		principal, err := requireScope(ctx, store.ScopeIngest)
		if err != nil {
			return nil, err
		}

		tokenName, err := nameOfToken(ctx, deps.Store, principal)
		if err != nil {
			return nil, err
		}

		imp, err := acceptPush(ctx, deps, principal, in, pushSpec{origin: store.OriginNative, job: native.Job})
		if err != nil {
			return nil, err
		}

		return &pushOutput{Body: importOf(imp, tokenName)}, nil
	})
}

// pushSpec is what a push endpoint records of a request: the origin and the client of its import, and
// the job that processes it.
type pushSpec struct {
	origin store.Origin
	// client is the client metadata of the import, nil for a push whose job records it.
	client map[string]string
	job    func(userID, importID int64) (store.NewJob, error)
}

// acceptPush writes the body of the request of in to the inbox, then creates the import that p
// describes and its job, and returns the import. A failure leaves no file.
func acceptPush(ctx context.Context, deps APIDeps, principal auth.Principal, in *pushInput, p pushSpec) (store.Import, error) {
	if in.request.ContentLength > deps.MaxIngestBody {
		return store.Import{}, bodyTooLarge(deps.MaxIngestBody)
	}

	name, err := deps.Inbox.Write(ctx, http.MaxBytesReader(in.writer, in.request.Body, deps.MaxIngestBody))
	if err != nil {
		return store.Import{}, pushError(err, deps.MaxIngestBody)
	}

	var imp store.Import

	err = deps.Store.WithTx(ctx, func(ctx context.Context, tx store.Repositories) error {
		var err error

		imp, err = queueImport(ctx, tx, deps.Jobs, store.NewImport{
			UserID:    principal.UserID,
			Origin:    p.origin,
			TokenID:   principal.TokenID,
			Client:    p.client,
			InboxFile: name,
		}, func(importID int64) (store.NewJob, error) { return p.job(principal.UserID, importID) })

		return err
	})
	if err != nil {
		err = fmt.Errorf("queue import of push: %w", err)

		return store.Import{}, pushError(errors.Join(err, deps.Inbox.Remove(context.WithoutCancel(ctx), name)), deps.MaxIngestBody)
	}

	return imp, nil
}

// haeClientName is the name of the client of a Health Auto Export push.
const haeClientName = "Health Auto Export"

// maxHAEHeader is the number of characters of a header of the app that the client of an import
// keeps (FR-3 of Health Auto Export endpoint).
const maxHAEHeader = 128

// haeClient returns the client of the import of a Health Auto Export push, from the headers of the
// app in header: each field left out when its header is missing or empty, and cut to maxHAEHeader
// characters.
func haeClient(header http.Header) map[string]string {
	client := map[string]string{"name": haeClientName}

	for _, field := range []struct{ key, header string }{
		{key: "automationId", header: "automation-id"},
		{key: "automationName", header: "automation-name"},
		{key: "aggregation", header: "automation-aggregation"},
		{key: "period", header: "automation-period"},
		{key: "sessionId", header: "session-id"},
	} {
		if value := header.Get(field.header); value != "" {
			client[field.key] = truncate(value, maxHAEHeader)
		}
	}

	return client
}

// truncate returns the first n characters of s, or s when it is not longer.
func truncate(s string, n int) string {
	count := 0

	for i := range s {
		if count == n {
			return s[:i]
		}

		count++
	}

	return s
}

// isJSON reports whether contentType names application/json, whatever its case and its parameters.
func isJSON(contentType string) bool {
	mediaType, _, err := mime.ParseMediaType(contentType)

	return err == nil && mediaType == "application/json"
}

// registerHealthAutoExportPush registers POST /api/v1/ingest/health-auto-export.
func registerHealthAutoExportPush(api huma.API, deps APIDeps) {
	huma.Register(api, huma.Operation{
		OperationID: "push-health-auto-export",
		Method:      http.MethodPost,
		Path:        "/api/v1/ingest/health-auto-export",
		Summary:     "Push data from Health Auto Export",
		Description: "Stores a payload of the JSON export format version 2 of the Health Auto Export iOS app, " +
			"which its REST API automations send, for processing, and answers 202 with its queued import, of " +
			"origin `hae`. The client of the import holds the headers of the app, each left out when missing " +
			"and cut to 128 characters: `automation-id`, `automation-name`, `automation-aggregation`, " +
			"`automation-period` and `session-id`. It behaves as `POST /api/v1/ingest`: the " +
			"request only checks the authentication, the media type and the size of the body, bounded by " +
			"`VERVE_MAX_INGEST_BODY`, and the import validates the payload. A body that is not " +
			"`application/json`, such as the CSV export format, answers 415 `unsupported_media_type` before it " +
			"is read. A payload of export version 1 fails its import. Accepts a session or a token with the " +
			"`ingest` scope.",
		Tags:          []string{"Ingestion"},
		Security:      scopeSecurity(store.ScopeIngest),
		DefaultStatus: http.StatusAccepted,
		Errors: []int{
			http.StatusUnauthorized, http.StatusForbidden, http.StatusRequestEntityTooLarge,
			http.StatusUnsupportedMediaType, http.StatusInsufficientStorage,
		},
		// Without a schema, so that Huma neither reads nor validates the body, which the operation streams.
		RequestBody: &huma.RequestBody{
			Description: "A payload of the JSON export format version 2 of Health Auto Export, `{\"data\": {...}}`. " +
				"It is validated by the import, not by the request.",
			Required: true,
			Content:  map[string]*huma.MediaType{"application/json": {}},
		},
	}, func(ctx context.Context, in *pushInput) (*pushOutput, error) {
		principal, err := requireScope(ctx, store.ScopeIngest)
		if err != nil {
			return nil, err
		}

		// Checked before the body is read, so that an automation set to CSV fails at once in the app.
		if !isJSON(in.request.Header.Get("Content-Type")) {
			return nil, &Problem{
				Type:   "about:blank",
				Title:  http.StatusText(http.StatusUnsupportedMediaType),
				Status: http.StatusUnsupportedMediaType,
				Detail: "the body must be application/json: set Export Format to JSON in the automation",
				Code:   "unsupported_media_type",
			}
		}

		tokenName, err := nameOfToken(ctx, deps.Store, principal)
		if err != nil {
			return nil, err
		}

		imp, err := acceptPush(ctx, deps, principal, in, pushSpec{
			origin: store.OriginHAE,
			client: haeClient(in.request.Header),
			job:    healthautoexport.Job,
		})
		if err != nil {
			return nil, err
		}

		return &pushOutput{Body: importOf(imp, tokenName)}, nil
	})
}

// pushError returns the response of a push that failed with err: 413 for a body larger than
// maxBody, 507 for a full disk, while the body is written or in the transaction of the import, and
// err otherwise.
func pushError(err error, maxBody int64) error {
	if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
		return bodyTooLarge(maxBody)
	}

	if isOutOfStorage(err) {
		return huma.NewError(http.StatusInsufficientStorage, outOfStorageDetail)
	}

	return err
}

// bodyTooLarge returns the 413 problem of a body larger than maxBody.
func bodyTooLarge(maxBody int64) error {
	return huma.NewError(http.StatusRequestEntityTooLarge,
		"the body is larger than "+strconv.FormatInt(maxBody, 10)+" bytes, the limit of VERVE_MAX_INGEST_BODY")
}

// nameOfToken returns the name of the token of principal, or empty for a session.
func nameOfToken(ctx context.Context, s store.Store, principal auth.Principal) (string, error) {
	if principal.Method != auth.MethodToken {
		return "", nil
	}

	tokens, err := s.APITokens().ListByUser(ctx, principal.UserID)
	if err != nil {
		return "", fmt.Errorf("list tokens: %w", err)
	}

	for _, token := range tokens {
		if token.ID == principal.TokenID {
			return token.Name, nil
		}
	}

	return "", nil
}

// outOfStorageDetail is the detail of the 507 problem of a full disk.
const outOfStorageDetail = "the server is out of storage, retry later"

// isOutOfStorage reports whether err is the failure of a full disk, or of a disk quota, while a file
// or the database is written.
func isOutOfStorage(err error) bool {
	return errors.Is(err, syscall.ENOSPC) || errors.Is(err, syscall.EDQUOT) || errors.Is(err, store.ErrFull)
}

// queueImport creates the queued import imp and its job, which newJob returns for the id of the
// import, through tx, and returns the import. Run in the transaction of the request, it commits or
// rolls back with it.
func queueImport(ctx context.Context, tx store.Repositories, jobs auth.JobQueue, imp store.NewImport,
	newJob func(importID int64) (store.NewJob, error),
) (store.Import, error) {
	created, err := tx.Imports().Create(ctx, imp)
	if err != nil {
		return store.Import{}, err
	}

	job, err := newJob(created.ID)
	if err != nil {
		return store.Import{}, err
	}

	if _, err := jobs.Enqueue(ctx, tx, job); err != nil {
		return store.Import{}, err
	}

	return created, nil
}
