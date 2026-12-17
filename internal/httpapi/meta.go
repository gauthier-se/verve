package httpapi

import (
	"context"
	"fmt"
	"net/http"

	"github.com/danielgtaylor/huma/v2"

	"github.com/gauthier-se/verve/internal/store"
)

// Meta describes the running server.
type Meta struct {
	Name            string `json:"name" example:"Verve" doc:"The name of the application."`
	Version         string `json:"version" example:"1.4.0" doc:"The version of the server, dev for a development build."`
	Commit          string `json:"commit" example:"3f9a1c2" doc:"The commit the server was built from, unknown for a development build."`
	BuildDate       string `json:"buildDate" example:"2026-10-28T10:00:00Z" doc:"When the server was built in RFC 3339 format, unknown for a development build."`
	DefaultLanguage string `json:"defaultLanguage" example:"en" doc:"The default language of the instance, which the pages without a session use when the browser language is not supported: the language that an admin chose, else en. A newer server can send languages that an older client does not know."`
}

// metaOutput is the response of GET /api/v1/meta.
type metaOutput struct {
	Body Meta
}

// registerMeta registers GET /api/v1/meta, which reports the build of deps.Version and the default
// language of the instance, read in deps.Store with deps.Settings.
func registerMeta(api huma.API, deps APIDeps) {
	huma.Register(api, huma.Operation{
		OperationID: "get-meta",
		Method:      http.MethodGet,
		Path:        "/api/v1/meta",
		Summary:     "Get the server metadata",
		Description: "Returns the name of the application, the build metadata of the server and the default " +
			"language of the instance, without authentication.",
		Tags: []string{"Meta"},
	}, func(ctx context.Context, _ *struct{}) (*metaOutput, error) {
		var repo store.InstanceSettingsRepository
		if deps.Store != nil {
			repo = deps.Store.InstanceSettings()
		}

		language, err := deps.Settings.DefaultLanguage(ctx, repo)
		if err != nil {
			return nil, fmt.Errorf("get meta: %w", err)
		}

		return &metaOutput{Body: Meta{
			Name:            "Verve",
			Version:         deps.Version.Version,
			Commit:          deps.Version.Commit,
			BuildDate:       deps.Version.BuildDate,
			DefaultLanguage: language,
		}}, nil
	})
}
