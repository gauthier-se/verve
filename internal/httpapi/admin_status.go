package httpapi

import (
	"context"
	"net/http"

	"github.com/danielgtaylor/huma/v2"

	"github.com/gauthier-se/verve/internal/config"
)

// ConfigWarning is a warning of the configuration that the server started with.
type ConfigWarning struct {
	Code string `json:"code" example:"public_url_missing" doc:"The stable code of the warning, which the web app translates. A newer server can send codes that an older client does not know."`
}

// AdminStatus is the status of the instance, as an admin reads it.
type AdminStatus struct {
	Warnings []ConfigWarning `json:"warnings" nullable:"false" doc:"The warnings of the configuration that the server started with, in a stable order. Empty when there is none."`
}

// adminStatusOutput is the response of GET /api/v1/admin/status.
type adminStatusOutput struct {
	Body AdminStatus
}

// registerAdminStatus registers GET /api/v1/admin/status, the status of the instance for an admin:
// the codes of warnings, the warnings of the configuration that the server started with.
func registerAdminStatus(api huma.API, warnings []config.Warning) {
	status := AdminStatus{Warnings: make([]ConfigWarning, 0, len(warnings))}
	for _, warning := range warnings {
		status.Warnings = append(status.Warnings, ConfigWarning{Code: warning.Code})
	}

	huma.Register(api, huma.Operation{
		OperationID: "get-admin-status",
		Method:      http.MethodGet,
		Path:        "/api/v1/admin/status",
		Summary:     "Get the status of the instance",
		Description: "Returns the warnings of the configuration that the server started with, for an admin. They change only with a restart.",
		Tags:        []string{"Status"},
		Security:    sessionSecurity(),
		Errors:      []int{http.StatusUnauthorized, http.StatusForbidden},
	}, func(ctx context.Context, _ *struct{}) (*adminStatusOutput, error) {
		if _, err := requireAdmin(ctx); err != nil {
			return nil, err
		}

		return &adminStatusOutput{Body: status}, nil
	})
}
