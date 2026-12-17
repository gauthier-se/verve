package audit

import (
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"maps"
	"net/netip"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/logging"
	"github.com/gauthier-se/verve/internal/store"
)

// eventsByConstructor holds an event of each constructor of the package, by the constructor's name.
func eventsByConstructor() map[string]Event {
	return map[string]Event{
		"LoginFailed":              LoginFailed("alice", 7),
		"LoginSucceeded":           LoginSucceeded(7, store.LoginPassword),
		"Logout":                   Logout(7),
		"PasswordChanged":          PasswordChanged(7),
		"SessionsRevoked":          SessionsRevoked(7, 1),
		"UserCreated":              UserCreated(7, store.RoleAdmin, SourceSetup),
		"UserInvited":              UserInvited(1, "bob", store.RoleMember),
		"UserDisabled":             UserDisabled(1, 7),
		"UserEnabled":              UserEnabled(1, 7),
		"UserRoleChanged":          UserRoleChanged(1, 7, store.RoleMember, store.RoleAdmin),
		"UserPasswordReset":        UserPasswordReset(0, 7),
		"PasswordResetLinkCreated": PasswordResetLinkCreated(1, 7),
		"PasswordResetCompleted":   PasswordResetCompleted(7),
		"UserDeletionRequested":    UserDeletionRequested(1, 7),
		"UserDeletionCompleted":    UserDeletionCompleted(7),
		"BackupCreated":            BackupCreated("manual", "verve-1.2.3-20261110T140305Z-manual.tar.zst"),
		"BackupRestored":           BackupRestored("verve-1.2.3-20261110T140305Z-manual.tar.zst"),
		"BackupCreatedBy":          BackupCreatedBy(1, "manual", "verve-1.2.3-20261110T140305Z-manual.tar.zst"),
		"BackupDownloaded":         BackupDownloaded(1, "verve-1.2.3-20261110T140305Z-manual.tar.zst"),
		"TokenRejected":            TokenRejected(7, 3, TokenRevoked),
		"APITokenCreated":          APITokenCreated(7, 3, "sync", []store.TokenScope{store.ScopeIngest}),
		"APITokenRevoked":          APITokenRevoked(7, 3, "sync"),
		"ImportStarted":            ImportStarted(7, 42, store.OriginNative),
		"ImportCompleted":          ImportCompleted(7, 42, store.OriginNative, store.ImportCounters{Received: 3}),
		"ImportFailed":             ImportFailed(7, 42, store.OriginNative, store.ImportCounters{Invalid: 1}),
		"ImportCancelled":          ImportCancelled(7, 42, store.OriginNative, store.ImportCounters{}),
		"DataDeleted": DataDeleted(7, DeletedData{
			Scope: &DeletedScope{SourceID: 3, Type: "body_mass", From: time.Date(2019, 1, 1, 0, 0, 0, 0, time.UTC)},
			Block: true, Samples: 1284,
		}),
		"BlockRuleCreated": BlockRuleCreated(7, BlockRule{
			ID: 5, Level: store.BlockSourceAndType, SourceID: 3, Type: "body_mass", Origin: store.BlockManual,
		}),
		"BlockRuleRemoved":        BlockRuleRemoved(7, BlockRule{ID: 5, Level: store.BlockRecord, Origin: store.BlockDeletion}),
		"InstanceSettingsChanged": InstanceSettingsChanged(1, []string{"default_language"}),
	}
}

// constructorNames returns the exported functions of the package that return an Event.
func constructorNames(t *testing.T) []string {
	t.Helper()

	sources, err := filepath.Glob("*.go")
	require.NoError(t, err)

	var names []string

	fset := token.NewFileSet()

	for _, source := range sources {
		if strings.HasSuffix(source, "_test.go") {
			continue
		}

		file, err := parser.ParseFile(fset, source, nil, 0)
		require.NoError(t, err)

		for _, decl := range file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if ok && fn.Recv == nil && fn.Name.IsExported() && returnsEvent(fn) {
				names = append(names, fn.Name.Name)
			}
		}
	}

	return names
}

func returnsEvent(fn *ast.FuncDecl) bool {
	if fn.Type.Results == nil {
		return false
	}

	return slices.ContainsFunc(fn.Type.Results.List, func(result *ast.Field) bool {
		ident, ok := result.Type.(*ast.Ident)

		return ok && ident.Name == "Event"
	})
}

// sensitiveKeys returns the keys of payload, at any depth, that the redaction rules of
// internal/logging mark as sensitive.
func sensitiveKeys(t *testing.T, payload any) []string {
	t.Helper()

	data, err := json.Marshal(payload)
	require.NoError(t, err)

	var decoded any
	require.NoError(t, json.Unmarshal(data, &decoded))

	return collectSensitiveKeys(decoded)
}

func collectSensitiveKeys(value any) []string {
	var keys []string

	switch v := value.(type) {
	case map[string]any:
		for key, member := range v {
			if logging.IsSensitive(key) {
				keys = append(keys, key)
			}

			keys = append(keys, collectSensitiveKeys(member)...)
		}
	case []any:
		for _, member := range v {
			keys = append(keys, collectSensitiveKeys(member)...)
		}
	}

	return keys
}

// Given the table of TestConstructors_PayloadsHaveNoSensitiveKey, then it lists every constructor
// of the package, so that a new constructor cannot skip the check.
func TestConstructors_TableListsEveryConstructor(t *testing.T) {
	t.Parallel()

	require.ElementsMatch(t, constructorNames(t), slices.Collect(maps.Keys(eventsByConstructor())))
}

// Given every event constructor, then no payload key is sensitive for the redaction rules of
// internal/logging, and the payload is a struct, never a free map.
func TestConstructors_PayloadsHaveNoSensitiveKey(t *testing.T) {
	t.Parallel()

	for name, event := range eventsByConstructor() {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			require.NotEmpty(t, event.eventType)
			require.Equal(t, reflect.Struct, reflect.TypeOf(event.payload).Kind())
			require.Empty(t, sensitiveKeys(t, event.payload))
		})
	}
}

// Given a payload with sensitive keys, at the top level or nested, then the check of the
// constructors finds them.
func TestSensitiveKeys_FindsKeysAtAnyDepth(t *testing.T) {
	t.Parallel()

	type nested struct {
		APIKey string `json:"api_key"`
	}

	type payload struct {
		Name     string   `json:"name"`
		Password string   `json:"Password"`
		Nested   nested   `json:"nested"`
		List     []nested `json:"list"`
	}

	got := sensitiveKeys(t, payload{List: []nested{{}}})

	require.ElementsMatch(t, []string{"Password", "api_key", "api_key"}, got)
}

// Given a failed login, then the event has the login failure type, carries the attempted login and
// has no actor. Its subject is the user of the login, or none for a login that no user has.
func TestLoginFailed(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name   string
		userID int64
	}{
		{name: "known login", userID: 7},
		{name: "unknown login", userID: 0},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			event := LoginFailed("alice", tt.userID)

			require.Equal(t, TypeLoginFailed, event.eventType)
			require.Zero(t, event.actorID)
			require.Equal(t, tt.userID, event.subjectID)

			data, err := json.Marshal(event.payload)
			require.NoError(t, err)
			require.JSONEq(t, `{"attempted":"alice"}`, string(data))
		})
	}
}

// Given failed logins from one client IP, then those of logins that no user has are aggregated on
// the client IP, so that trying many logins does not escape aggregation, and those of a user on the
// client IP and that user, so that a burst row never shows a user the attempts on another account.
// Without a request, they are not aggregated.
func TestLoginFailed_IsAggregatedOnTheClientIPAndTheUser(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		meta Meta
		// want holds the aggregation keys of the failures of unknown logins, of user 7 twice and of
		// user 8.
		want []string
	}{
		{
			name: "request",
			meta: Meta{IP: netip.MustParseAddr("203.0.113.7")},
			want: []string{"203.0.113.7", "203.0.113.7", "203.0.113.7 user 7", "203.0.113.7 user 7", "203.0.113.7 user 8"},
		},
		{name: "no request", meta: Meta{}, want: []string{"", "", "", "", ""}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			ctx := WithMeta(t.Context(), tt.meta)
			events := &fakeEvents{}

			for _, event := range []Event{
				LoginFailed("bob", 0), LoginFailed("carol", 0),
				LoginFailed("alice", 7), LoginFailed("ALICE@example.com", 7),
				LoginFailed("dave", 8),
			} {
				require.NoError(t, Record(ctx, events, event))
			}

			keys := make([]string, 0, len(events.appended))
			for _, event := range events.appended {
				keys = append(keys, event.AggregationKey)
			}

			require.Equal(t, tt.want, keys)
		})
	}
}

// Given a failed login for an unknown username, then the attempted username is truncated to 64
// characters, not bytes, and the event has no subject.
func TestLoginFailed_TruncatesTheAttemptedLoginTo64Characters(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name      string
		attempted string
		want      string
	}{
		{name: "short", attempted: "alice", want: "alice"},
		{name: "exactly the limit", attempted: strings.Repeat("a", 64), want: strings.Repeat("a", 64)},
		{name: "over the limit", attempted: strings.Repeat("a", 65), want: strings.Repeat("a", 64)},
		{name: "multibyte over the limit", attempted: strings.Repeat("é", 100), want: strings.Repeat("é", 64)},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			event := LoginFailed(tt.attempted, 0)

			require.Zero(t, event.subjectID)
			require.Equal(t, loginFailedPayload{Attempted: tt.want}, event.payload)
		})
	}
}

// Given a successful login, then the event has the login type, the user as actor, no subject, and
// the login method. It is never aggregated.
func TestLoginSucceeded(t *testing.T) {
	t.Parallel()

	event := LoginSucceeded(7, store.LoginPassword)

	require.Equal(t, TypeLoginSucceeded, event.eventType)
	require.Equal(t, int64(7), event.actorID)
	require.Zero(t, event.subjectID)
	require.False(t, event.aggregateOnClientIP)

	data, err := json.Marshal(event.payload)
	require.NoError(t, err)
	require.JSONEq(t, `{"method":"password"}`, string(data))
}

// Given a user created by the setup or by the command line, then the event has the user creation
// type, no actor, since no user acted, the new user as subject, and their role and where they were
// created from. It is never aggregated.
func TestUserCreated(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name   string
		role   store.UserRole
		source UserSource
		want   string
	}{
		{name: "setup", role: store.RoleAdmin, source: SourceSetup, want: `{"role":"admin","source":"setup"}`},
		{name: "command line", role: store.RoleMember, source: SourceCLI, want: `{"role":"member","source":"cli"}`},
		{name: "invitation", role: store.RoleMember, source: SourceInvitation, want: `{"role":"member","source":"invitation"}`},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			event := UserCreated(7, tt.role, tt.source)

			require.Equal(t, TypeUserCreated, event.eventType)
			require.Equal(t, "user.created", TypeUserCreated)
			require.Zero(t, event.actorID)
			require.Equal(t, int64(7), event.subjectID)
			require.False(t, event.aggregateOnClientIP)

			data, err := json.Marshal(event.payload)
			require.NoError(t, err)
			require.JSONEq(t, tt.want, string(data))
		})
	}
}

// Given a logout, then the event has the logout type, the user as actor, no subject and an empty
// payload. It is never aggregated.
func TestLogout(t *testing.T) {
	t.Parallel()

	event := Logout(7)

	require.Equal(t, TypeLogout, event.eventType)
	require.Equal(t, int64(7), event.actorID)
	require.Zero(t, event.subjectID)
	require.False(t, event.aggregateOnClientIP)

	data, err := json.Marshal(event.payload)
	require.NoError(t, err)
	require.JSONEq(t, `{}`, string(data))
}

// Given a password change, then the event has the password change type, the user as actor, no
// subject and an empty payload. It is never aggregated.
func TestPasswordChanged(t *testing.T) {
	t.Parallel()

	event := PasswordChanged(7)

	require.Equal(t, TypePasswordChanged, event.eventType)
	require.Equal(t, "auth.password_changed", TypePasswordChanged)
	require.Equal(t, int64(7), event.actorID)
	require.Zero(t, event.subjectID)
	require.False(t, event.aggregateOnClientIP)

	data, err := json.Marshal(event.payload)
	require.NoError(t, err)
	require.JSONEq(t, `{}`, string(data))
}

// Given a password reset through a reset link, then the event has the reset completion type, the
// user as actor, no subject and an empty payload. It is never aggregated.
func TestPasswordResetCompleted(t *testing.T) {
	t.Parallel()

	event := PasswordResetCompleted(7)

	require.Equal(t, TypePasswordResetCompleted, event.eventType)
	require.Equal(t, "auth.password_reset_completed", TypePasswordResetCompleted)
	require.Equal(t, int64(7), event.actorID)
	require.Zero(t, event.subjectID)
	require.False(t, event.aggregateOnClientIP)

	data, err := json.Marshal(event.payload)
	require.NoError(t, err)
	require.JSONEq(t, `{}`, string(data))
}

// Given sessions that a user revoked, then the event has the session revocation type, the user as
// actor, no subject, and the number of sessions revoked. It is never aggregated.
func TestSessionsRevoked(t *testing.T) {
	t.Parallel()

	event := SessionsRevoked(7, 3)

	require.Equal(t, TypeSessionRevoked, event.eventType)
	require.Equal(t, "auth.session_revoked", TypeSessionRevoked)
	require.Equal(t, int64(7), event.actorID)
	require.Zero(t, event.subjectID)
	require.False(t, event.aggregateOnClientIP)

	data, err := json.Marshal(event.payload)
	require.NoError(t, err)
	require.JSONEq(t, `{"revoked":3}`, string(data))
}

// Given an invitation, then the event has the invitation type, the admin as actor, no subject, and
// the username and role of the invitation.
func TestUserInvited(t *testing.T) {
	t.Parallel()

	event := UserInvited(1, "bob", store.RoleMember)

	require.Equal(t, "user.invited", event.eventType)
	require.Equal(t, int64(1), event.actorID)
	require.Zero(t, event.subjectID)
	require.False(t, event.aggregateOnClientIP)

	data, err := json.Marshal(event.payload)
	require.NoError(t, err)
	require.JSONEq(t, `{"username":"bob","role":"member"}`, string(data))
}

// Given a backup, then the event has the backup type, no actor and no subject, and the reason and
// the file name of the backup.
func TestBackupCreated(t *testing.T) {
	t.Parallel()

	event := BackupCreated("manual", "verve-1.2.3-20261110T140305Z-manual.tar.zst")

	require.Equal(t, "backup.created", event.eventType)
	require.Zero(t, event.actorID)
	require.Zero(t, event.subjectID)
	require.False(t, event.aggregateOnClientIP)

	data, err := json.Marshal(event.payload)
	require.NoError(t, err)
	require.JSONEq(t, `{"reason":"manual","file":"verve-1.2.3-20261110T140305Z-manual.tar.zst"}`, string(data))
}

// Given a backup that an admin asked for, then the event has the backup type, the admin as actor,
// no subject, and the reason and the file name of the backup.
func TestBackupCreatedBy(t *testing.T) {
	t.Parallel()

	event := BackupCreatedBy(1, "manual", "verve-1.2.3-20261110T140305Z-manual.tar.zst")

	require.Equal(t, "backup.created", event.eventType)
	require.Equal(t, int64(1), event.actorID)
	require.Zero(t, event.subjectID)
	require.False(t, event.aggregateOnClientIP)

	data, err := json.Marshal(event.payload)
	require.NoError(t, err)
	require.JSONEq(t, `{"reason":"manual","file":"verve-1.2.3-20261110T140305Z-manual.tar.zst"}`, string(data))
}

// Given the download of a backup, then the event has the download type, the admin as actor, no
// subject, and the file name of the archive.
func TestBackupDownloaded(t *testing.T) {
	t.Parallel()

	event := BackupDownloaded(1, "verve-1.2.3-20261110T140305Z-manual.tar.zst")

	require.Equal(t, TypeBackupDownloaded, event.eventType)
	require.Equal(t, "backup.downloaded", TypeBackupDownloaded)
	require.Equal(t, int64(1), event.actorID)
	require.Zero(t, event.subjectID)
	require.False(t, event.aggregateOnClientIP)

	data, err := json.Marshal(event.payload)
	require.NoError(t, err)
	require.JSONEq(t, `{"file":"verve-1.2.3-20261110T140305Z-manual.tar.zst"}`, string(data))
}

// Given a restore, then the event has the restore type, no actor and no subject, and the file name
// of the archive.
func TestBackupRestored(t *testing.T) {
	t.Parallel()

	event := BackupRestored("verve-1.2.3-20261110T140305Z-manual.tar.zst")

	require.Equal(t, "backup.restored", event.eventType)
	require.Zero(t, event.actorID)
	require.Zero(t, event.subjectID)
	require.False(t, event.aggregateOnClientIP)

	data, err := json.Marshal(event.payload)
	require.NoError(t, err)
	require.JSONEq(t, `{"file":"verve-1.2.3-20261110T140305Z-manual.tar.zst"}`, string(data))
}

// Given an admin action on an account, then the event has its type, the admin as actor, or the
// system for 0, the user as subject, and the details of the action. It is never aggregated.
func TestAdminActions(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name      string
		event     Event
		eventType string
		actor     int64
		want      string
	}{
		{name: "disabled", event: UserDisabled(1, 7), eventType: "user.disabled", actor: 1, want: `{}`},
		{name: "enabled by the system", event: UserEnabled(0, 7), eventType: "user.enabled", want: `{}`},
		{name: "role changed", event: UserRoleChanged(1, 7, store.RoleMember, store.RoleAdmin),
			eventType: "user.role_changed", actor: 1, want: `{"from":"member","to":"admin"}`},
		{name: "password reset by the system", event: UserPasswordReset(0, 7), eventType: "user.password_reset", want: `{}`},
		{name: "password reset link created", event: PasswordResetLinkCreated(1, 7),
			eventType: "user.password_reset_link_created", actor: 1, want: `{}`},
		{name: "deletion requested", event: UserDeletionRequested(1, 7), eventType: "user.deletion_requested", actor: 1, want: `{}`},
		{name: "deletion completed by the system", event: UserDeletionCompleted(7), eventType: "user.deletion_completed", want: `{}`},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			require.Equal(t, tt.eventType, tt.event.eventType)
			require.Equal(t, tt.actor, tt.event.actorID)
			require.Equal(t, int64(7), tt.event.subjectID)
			require.False(t, tt.event.aggregateOnClientIP)

			data, err := json.Marshal(tt.event.payload)
			require.NoError(t, err)
			require.JSONEq(t, tt.want, string(data))
		})
	}
}

// Given a request with a revoked or expired token, or a token of a disabled user, then the event is
// token.rejected, without actor, about the owner of the token, with the token id and the reason in
// the payload.
func TestTokenRejected(t *testing.T) {
	t.Parallel()

	for reason, want := range map[TokenRejection]string{ //nolint:gosec // G101: audit payloads, not credentials
		TokenRevoked:      `{"id":3,"reason":"revoked"}`,
		TokenExpired:      `{"id":3,"reason":"expired"}`,
		TokenUserDisabled: `{"id":3,"reason":"user_disabled"}`,
	} {
		event := TokenRejected(7, 3, reason)

		require.Equal(t, "token.rejected", event.eventType)
		require.Zero(t, event.actorID)
		require.Equal(t, int64(7), event.subjectID)

		data, err := json.Marshal(event.payload)
		require.NoError(t, err)
		require.JSONEq(t, want, string(data))
	}
}

// Given rejections of two tokens, with or without a request, then their bursts are aggregated on the
// token and the reason, whatever the client IP, so that an automation retrying a revoked token from
// changing addresses fills one row.
func TestTokenRejected_IsAggregatedOnTheTokenAndTheReason(t *testing.T) {
	t.Parallel()

	for _, meta := range []Meta{{IP: netip.MustParseAddr("203.0.113.7")}, {}} {
		ctx := WithMeta(t.Context(), meta)
		events := &fakeEvents{}

		for _, event := range []Event{
			TokenRejected(7, 3, TokenRevoked), TokenRejected(7, 3, TokenRevoked),
			TokenRejected(7, 3, TokenExpired), TokenRejected(7, 4, TokenRevoked),
		} {
			require.NoError(t, Record(ctx, events, event))
		}

		keys := make([]string, 0, len(events.appended))
		for _, event := range events.appended {
			keys = append(keys, event.AggregationKey)
		}

		require.Equal(t, []string{"token 3 revoked", "token 3 revoked", "token 3 expired", "token 4 revoked"}, keys)
	}
}

// Given a token that a user created, then the event has the token creation type, the user as actor,
// no subject, and the id, the name and the scopes of the token, never the token. It is never
// aggregated.
func TestAPITokenCreated(t *testing.T) {
	t.Parallel()

	event := APITokenCreated(7, 3, "Health Auto Export", []store.TokenScope{store.ScopeIngest, store.ScopeRead})

	require.Equal(t, TypeTokenCreated, event.eventType)
	require.Equal(t, "token.created", TypeTokenCreated)
	require.Equal(t, int64(7), event.actorID)
	require.Zero(t, event.subjectID)
	require.False(t, event.aggregateOnClientIP)
	require.Empty(t, event.aggregationKey)

	data, err := json.Marshal(event.payload)
	require.NoError(t, err)
	require.JSONEq(t, `{"id":3,"name":"Health Auto Export","scopes":["ingest","read"]}`, string(data))
}

// Given a token that a user revoked, then the event has the token revocation type, the user as
// actor, no subject, and the id and the name of the token. It is never aggregated.
func TestAPITokenRevoked(t *testing.T) {
	t.Parallel()

	event := APITokenRevoked(7, 3, "Health Auto Export")

	require.Equal(t, TypeTokenRevoked, event.eventType)
	require.Equal(t, "token.revoked", TypeTokenRevoked)
	require.Equal(t, int64(7), event.actorID)
	require.Zero(t, event.subjectID)
	require.False(t, event.aggregateOnClientIP)
	require.Empty(t, event.aggregationKey)

	data, err := json.Marshal(event.payload)
	require.NoError(t, err)
	require.JSONEq(t, `{"id":3,"name":"Health Auto Export"}`, string(data))
}

// Given an import that a job starts, then the event has the import start type, the user of the
// import as actor, no subject, and the id and the origin of the import. It is never aggregated.
func TestImportStarted(t *testing.T) {
	t.Parallel()

	event := ImportStarted(7, 42, store.OriginNative)

	require.Equal(t, TypeImportStarted, event.eventType)
	require.Equal(t, "import.started", TypeImportStarted)
	require.Equal(t, int64(7), event.actorID)
	require.Zero(t, event.subjectID)
	require.False(t, event.aggregateOnClientIP)
	require.Empty(t, event.aggregationKey)

	data, err := json.Marshal(event.payload)
	require.NoError(t, err)
	require.JSONEq(t, `{"id":42,"origin":"native"}`, string(data))
}

// Given an import that ends completed, failed or cancelled, then the event has the type of its end,
// the user of the import as actor, no subject, and the id, the origin and every total counter of
// the import, those at zero included. It is never aggregated.
func TestImportEnded(t *testing.T) {
	t.Parallel()

	counters := store.ImportCounters{
		Received: 1201, Inserted: 1180, Duplicates: 18, Invalid: 2, Unsupported: 1, Warnings: 1, Deleted: 1,
	}

	tests := []struct {
		event    Event
		wantType string
	}{
		{event: ImportCompleted(7, 42, store.OriginHAE, counters), wantType: "import.completed"},
		{event: ImportFailed(7, 42, store.OriginHAE, counters), wantType: "import.failed"},
		{event: ImportCancelled(7, 42, store.OriginHAE, counters), wantType: "import.cancelled"},
	}

	for _, tt := range tests {
		t.Run(tt.wantType, func(t *testing.T) {
			t.Parallel()

			require.Equal(t, tt.wantType, tt.event.eventType)
			require.Equal(t, int64(7), tt.event.actorID)
			require.Zero(t, tt.event.subjectID)
			require.False(t, tt.event.aggregateOnClientIP)
			require.Empty(t, tt.event.aggregationKey)

			data, err := json.Marshal(tt.event.payload)
			require.NoError(t, err)
			require.JSONEq(t, `{"id":42,"origin":"hae","counters":{
				"received":1201,"inserted":1180,"updated":0,"duplicates":18,"blocked":0,"invalid":2,
				"unsupported":1,"suspicious":0,"warnings":1,"deleted":1,"notFound":0}}`, string(data))
		})
	}

	require.Equal(t, "import.completed", TypeImportCompleted)
	require.Equal(t, "import.failed", TypeImportFailed)
	require.Equal(t, "import.cancelled", TypeImportCancelled)
}

// Given a deletion of records or of a scope, then data.deleted has the user as actor, no subject,
// and the target and its counts in the payload, a member of the scope left out when it has none, its
// bounds as RFC 3339 instants in UTC, and never the ids of records or values. It is never
// aggregated.
func TestDataDeleted(t *testing.T) {
	t.Parallel()

	paris := time.FixedZone("CET", 3600)

	tests := []struct {
		name    string
		deleted DeletedData
		want    string
	}{
		{
			name:    "Records",
			deleted: DeletedData{Block: true, Samples: 3},
			want:    `{"target":"records","block":true,"samples":3,"workouts":0}`,
		},
		{
			name: "Scope",
			deleted: DeletedData{
				Scope: &DeletedScope{
					SourceID: 3, Type: "body_mass",
					From: time.Date(2019, 1, 1, 1, 0, 0, 0, paris), To: time.Date(2022, 1, 1, 0, 0, 0, 0, time.UTC),
				},
				Block: true, Samples: 1284,
			},
			want: `{"target":"scope","sourceId":3,"type":"body_mass","from":"2019-01-01T00:00:00Z",` +
				`"to":"2022-01-01T00:00:00Z","block":true,"samples":1284,"workouts":0}`,
		},
		{
			name:    "SourceWithoutBlock",
			deleted: DeletedData{Scope: &DeletedScope{SourceID: 3}, Samples: 10, Workouts: 2},
			want:    `{"target":"scope","sourceId":3,"block":false,"samples":10,"workouts":2}`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			event := DataDeleted(7, tt.deleted)

			require.Equal(t, TypeDataDeleted, event.eventType)
			require.Equal(t, int64(7), event.actorID)
			require.Zero(t, event.subjectID)
			require.False(t, event.aggregateOnClientIP)
			require.Empty(t, event.aggregationKey)

			data, err := json.Marshal(event.payload)
			require.NoError(t, err)
			require.JSONEq(t, tt.want, string(data))
		})
	}

	require.Equal(t, "data.deleted", TypeDataDeleted)
}

// Given a block rule created or removed, then block_rule.created or block_rule.removed has the user
// as actor, no subject, and the rule in the payload, its level by its name in the API, a member left
// out when the rule has none and its bounds as RFC 3339 instants in UTC, and a record rule with its
// id, level and origin only. It is never aggregated.
func TestBlockRuleCreatedAndRemoved(t *testing.T) {
	t.Parallel()

	paris := time.FixedZone("CET", 3600)

	tests := []struct {
		name string
		rule BlockRule
		want string
	}{
		{
			name: "SourceAndTypeInARange",
			rule: BlockRule{
				ID: 5, Level: store.BlockSourceAndType, SourceID: 3, Type: "body_mass",
				From: time.Date(2019, 1, 1, 1, 0, 0, 0, paris), To: time.Date(2022, 1, 1, 0, 0, 0, 0, time.UTC),
				Origin: store.BlockManual,
			},
			want: `{"id":5,"level":"sourceAndType","sourceId":3,"type":"body_mass","from":"2019-01-01T00:00:00Z",` +
				`"to":"2022-01-01T00:00:00Z","origin":"manual"}`,
		},
		{
			name: "Type",
			rule: BlockRule{ID: 6, Level: store.BlockType, Type: "heart_rate", Origin: store.BlockDeletion},
			want: `{"id":6,"level":"type","type":"heart_rate","origin":"deletion"}`,
		},
		{
			name: "Source",
			rule: BlockRule{ID: 7, Level: store.BlockSource, SourceID: 3, To: time.Date(2022, 1, 1, 0, 0, 0, 0, time.UTC), Origin: store.BlockManual},
			want: `{"id":7,"level":"source","sourceId":3,"to":"2022-01-01T00:00:00Z","origin":"manual"}`,
		},
		{
			name: "RecordWithItsIDLevelAndOriginOnly",
			rule: BlockRule{ID: 8, Level: store.BlockRecord, SourceID: 3, Type: "body_mass", Origin: store.BlockDeletion},
			want: `{"id":8,"level":"record","origin":"deletion"}`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			for eventType, event := range map[string]Event{
				TypeBlockRuleCreated: BlockRuleCreated(7, tt.rule),
				TypeBlockRuleRemoved: BlockRuleRemoved(7, tt.rule),
			} {
				require.Equal(t, eventType, event.eventType)
				require.Equal(t, int64(7), event.actorID)
				require.Zero(t, event.subjectID)
				require.False(t, event.aggregateOnClientIP)
				require.Empty(t, event.aggregationKey)

				data, err := json.Marshal(event.payload)
				require.NoError(t, err)
				require.JSONEq(t, tt.want, string(data), eventType)
			}
		})
	}

	require.Equal(t, "block_rule.created", TypeBlockRuleCreated)
	require.Equal(t, "block_rule.removed", TypeBlockRuleRemoved)
}

// Given a change of the instance settings, then instance.settings_changed has the admin as actor, no
// subject, and the keys of the settings it changed in the payload, never their values. It is never
// aggregated.
func TestInstanceSettingsChanged(t *testing.T) {
	t.Parallel()

	event := InstanceSettingsChanged(1, []string{"default_language", "map_mode"})

	require.Equal(t, TypeInstanceSettingsChanged, event.eventType)
	require.Equal(t, int64(1), event.actorID)
	require.Zero(t, event.subjectID)
	require.False(t, event.aggregateOnClientIP)
	require.Empty(t, event.aggregationKey)

	data, err := json.Marshal(event.payload)
	require.NoError(t, err)
	require.JSONEq(t, `{"keys":["default_language","map_mode"]}`, string(data))

	require.Equal(t, "instance.settings_changed", TypeInstanceSettingsChanged)
}
