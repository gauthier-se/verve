package healthautoexport

import "net/http"

// clientName is the name of the client of the imports that the app pushes.
const clientName = "Health Auto Export"

// maxHeader is the number of characters of a header of the app that the client of an import keeps.
const maxHeader = 128

// Client returns the client metadata of the import of a push of the app, from the headers of its
// request (FR-3): its name, and the automation and the run that sent it. A field is left out when
// its header is missing or empty, and a value is cut to 128 characters.
func Client(header http.Header) map[string]string {
	client := map[string]string{"name": clientName}

	for _, field := range []struct{ key, header string }{
		{key: clientAutomationID, header: "automation-id"},
		{key: clientAutomationName, header: "automation-name"},
		{key: clientAggregation, header: "automation-aggregation"},
		{key: "period", header: "automation-period"},
		{key: "sessionId", header: "session-id"},
	} {
		if value := header.Get(field.header); value != "" {
			client[field.key] = truncate(value, maxHeader)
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

// The keys of the client of an import that hold the automation of its request, and the grouping of
// its points.
const (
	clientAutomationID   = "automationId"
	clientAutomationName = "automationName"
	clientAggregation    = "aggregation"
)

// AutomationOf returns the id and the name of the automation that client, the client metadata of
// an import of a push of the app, records. The id is empty for a request without automation-id.
func AutomationOf(client map[string]string) (id, name string) {
	return client[clientAutomationID], client[clientAutomationName]
}
