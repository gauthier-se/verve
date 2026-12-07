package audit_test

import (
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// eventTypes returns the values of the Type constants of this package, read from its source, so
// that a type added to it is checked without a list to keep up to date.
func eventTypes(t *testing.T) []string {
	t.Helper()

	files, err := filepath.Glob("*.go")
	require.NoError(t, err)

	fset := token.NewFileSet()

	var types []string

	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}

		parsed, err := parser.ParseFile(fset, file, nil, parser.SkipObjectResolution)
		require.NoError(t, err)

		for _, decl := range parsed.Decls {
			gen, ok := decl.(*ast.GenDecl)
			if !ok || gen.Tok != token.CONST {
				continue
			}

			for _, spec := range gen.Specs {
				types = append(types, typeValues(t, spec.(*ast.ValueSpec))...)
			}
		}
	}

	require.NotEmpty(t, types)

	return types
}

// typeValues returns the string values of the constants of spec whose name starts with Type.
func typeValues(t *testing.T, spec *ast.ValueSpec) []string {
	t.Helper()

	var values []string

	for i, name := range spec.Names {
		if !strings.HasPrefix(name.Name, "Type") || i >= len(spec.Values) {
			continue
		}

		lit, ok := spec.Values[i].(*ast.BasicLit)
		require.True(t, ok && lit.Kind == token.STRING, "%s is not a string literal", name.Name)

		value, err := strconv.Unquote(lit.Value)
		require.NoError(t, err)

		values = append(values, value)
	}

	return values
}

// typeTexts reads the names of the audit event types in web/src/locales/<language>/common.json, by
// type, such as "Failed login" for auth.login_failed.
func typeTexts(t *testing.T, language string) map[string]string {
	t.Helper()

	data, err := os.ReadFile(filepath.Join("..", "..", "web", "src", "locales", language, "common.json")) //nolint:gosec // G304: a locale file of the repository
	require.NoError(t, err)

	var common struct {
		AuditEvents struct {
			Types map[string]map[string]string `json:"types"`
		} `json:"auditEvents"`
	}
	require.NoError(t, json.Unmarshal(data, &common), language)

	texts := make(map[string]string)

	for category, names := range common.AuditEvents.Types {
		for name, text := range names {
			texts[category+"."+name] = text
		}
	}

	return texts
}

// Given an event type of this package, then the web app names it in English and in French. Given a
// type in its files that this package lacks, then the test fails too.
func TestTranslations_NameEveryEventType(t *testing.T) {
	t.Parallel()

	types := eventTypes(t)

	for _, language := range []string{"en", "fr"} {
		t.Run(language, func(t *testing.T) {
			t.Parallel()

			texts := typeTexts(t, language)

			for _, typ := range types {
				require.NotEmpty(t, strings.TrimSpace(texts[typ]), "%s has no name", typ)
			}

			require.ElementsMatch(t, types, slices.Collect(maps.Keys(texts)),
				"the types of the file and those of the package differ")
		})
	}
}
