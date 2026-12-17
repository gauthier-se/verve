// Package audit records the audit log. Events are built only by the constructors of this package,
// whose payloads are closed lists of fields, so that no event can carry a secret or a health value.
package audit

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/gauthier-se/verve/internal/store"
)

// The types of the audit events.
const (
	TypeLoginFailed                  = "auth.login_failed"
	TypeLoginSucceeded               = "auth.login_succeeded"
	TypeLogout                       = "auth.logout"
	TypePasswordChanged              = "auth.password_changed"
	TypeSessionRevoked               = "auth.session_revoked"
	TypeUserCreated                  = "user.created"
	TypeUserInvited                  = "user.invited"
	TypeUserDisabled                 = "user.disabled"
	TypeUserEnabled                  = "user.enabled"
	TypeUserRoleChanged              = "user.role_changed"
	TypeUserPasswordReset            = "user.password_reset"
	TypeUserPasswordResetLinkCreated = "user.password_reset_link_created"
	TypePasswordResetCompleted       = "auth.password_reset_completed"
	TypeUserDeletionRequested        = "user.deletion_requested"
	TypeUserDeletionCompleted        = "user.deletion_completed"
	TypeBackupCreated                = "backup.created"
	TypeBackupRestored               = "backup.restored"
	TypeBackupDownloaded             = "backup.downloaded"
	TypeTokenCreated                 = "token.created"
	TypeTokenRevoked                 = "token.revoked"
	TypeTokenRejected                = "token.rejected"
	TypeImportStarted                = "import.started"
	TypeImportCompleted              = "import.completed"
	TypeImportFailed                 = "import.failed"
	TypeImportCancelled              = "import.cancelled"
	TypeDataDeleted                  = "data.deleted"
	TypeBlockRuleCreated             = "block_rule.created"
	TypeBlockRuleRemoved             = "block_rule.removed"
	TypeInstanceSettingsChanged      = "instance.settings_changed"
)

// Event is an audit event to record, built by a constructor of this package.
type Event struct {
	eventType string
	// actorID is the user who acted, or 0 for the system.
	actorID int64
	// subjectID is the user the event is about, or 0 for none.
	subjectID int64
	// aggregateOnClientIP aggregates the bursts of the event on the client IP of the request, and on
	// the subject when there is one.
	aggregateOnClientIP bool
	// aggregationKey, when not empty, aggregates the bursts of the event on it, whatever the client.
	aggregationKey string
	// payload is a struct of the constructor, never a free map.
	payload any
}

// maxAttemptedLogin is the number of characters kept of an attempted login, which the client chooses.
const maxAttemptedLogin = 64

type loginFailedPayload struct {
	Attempted string `json:"attempted"`
}

// LoginFailed is a failed login, with the login that was attempted, truncated, about the user of
// userID who has that login, or about no one for 0. Its bursts are aggregated on the client IP
// rather than the login, so that trying many logins that no user has does not escape aggregation,
// and on the user too, so that a burst row never shows a user the attempts on another account.
func LoginFailed(attempted string, userID int64) Event {
	return Event{
		eventType:           TypeLoginFailed,
		subjectID:           userID,
		aggregateOnClientIP: true,
		payload:             loginFailedPayload{Attempted: truncate(attempted, maxAttemptedLogin)},
	}
}

type loginSucceededPayload struct {
	Method store.LoginMethod `json:"method"`
}

// LoginSucceeded is the login of the user of userID, with method.
func LoginSucceeded(userID int64, method store.LoginMethod) Event {
	return Event{
		eventType: TypeLoginSucceeded,
		actorID:   userID,
		payload:   loginSucceededPayload{Method: method},
	}
}

type logoutPayload struct{}

// Logout is the user of userID ending their session.
func Logout(userID int64) Event {
	return Event{
		eventType: TypeLogout,
		actorID:   userID,
		payload:   logoutPayload{},
	}
}

type passwordChangedPayload struct{}

// PasswordChanged is the user of userID changing their password, which revoked their other
// sessions.
func PasswordChanged(userID int64) Event {
	return Event{
		eventType: TypePasswordChanged,
		actorID:   userID,
		payload:   passwordChangedPayload{},
	}
}

type sessionsRevokedPayload struct {
	Revoked int64 `json:"revoked"`
}

// SessionsRevoked is the user of userID revoking some of their sessions at once, revoked being how
// many: one from the sessions page, or all but the current one. Its type is TypeSessionRevoked.
func SessionsRevoked(userID, revoked int64) Event {
	return Event{
		eventType: TypeSessionRevoked,
		actorID:   userID,
		payload:   sessionsRevokedPayload{Revoked: revoked},
	}
}

// UserSource is where a user was created from.
type UserSource string

// The sources of a user.
const (
	// SourceSetup is the setup page, which creates the first admin with the setup token.
	SourceSetup UserSource = "setup"
	// SourceCLI is verve user create.
	SourceCLI UserSource = "cli"
	// SourceInvitation is an invitation, accepted by the invitee.
	SourceInvitation UserSource = "invitation"
)

type userCreatedPayload struct {
	Role   store.UserRole `json:"role"`
	Source UserSource     `json:"source"`
}

// UserCreated is the creation of the user of userID, with role, from source. It has no actor: no
// user acted, since the setup comes before any user, the command line has none, and the invitee of
// an invitation is not a user until it creates them.
func UserCreated(userID int64, role store.UserRole, source UserSource) Event {
	return Event{
		eventType: TypeUserCreated,
		subjectID: userID,
		payload:   userCreatedPayload{Role: role, Source: source},
	}
}

type userInvitedPayload struct {
	Username string         `json:"username"`
	Role     store.UserRole `json:"role"`
}

// UserInvited is the admin of adminID inviting username with role. It has no subject: the user does
// not exist until the invitation is accepted, which records UserCreated.
func UserInvited(adminID int64, username string, role store.UserRole) Event {
	return Event{
		eventType: TypeUserInvited,
		actorID:   adminID,
		payload:   userInvitedPayload{Username: username, Role: role},
	}
}

type userDisabledPayload struct{}

// UserDisabled is the admin of adminID, or the system for 0, disabling the user of userID, which
// revoked their sessions.
func UserDisabled(adminID, userID int64) Event {
	return Event{
		eventType: TypeUserDisabled,
		actorID:   adminID,
		subjectID: userID,
		payload:   userDisabledPayload{},
	}
}

type userEnabledPayload struct{}

// UserEnabled is the admin of adminID, or the system for 0, enabling the user of userID again.
func UserEnabled(adminID, userID int64) Event {
	return Event{
		eventType: TypeUserEnabled,
		actorID:   adminID,
		subjectID: userID,
		payload:   userEnabledPayload{},
	}
}

type userRoleChangedPayload struct {
	From store.UserRole `json:"from"`
	To   store.UserRole `json:"to"`
}

// UserRoleChanged is the admin of adminID, or the system for 0, changing the role of the user of
// userID from one role to another, which revoked their sessions.
func UserRoleChanged(adminID, userID int64, from, to store.UserRole) Event {
	return Event{
		eventType: TypeUserRoleChanged,
		actorID:   adminID,
		subjectID: userID,
		payload:   userRoleChangedPayload{From: from, To: to},
	}
}

type userPasswordResetPayload struct{}

// UserPasswordReset is the admin of adminID, or the system for 0, replacing the password of the
// user of userID, which revoked their sessions.
func UserPasswordReset(adminID, userID int64) Event {
	return Event{
		eventType: TypeUserPasswordReset,
		actorID:   adminID,
		subjectID: userID,
		payload:   userPasswordResetPayload{},
	}
}

type passwordResetLinkCreatedPayload struct{}

// PasswordResetLinkCreated is the admin of adminID creating a password reset link for the user of
// userID, which replaced their earlier links.
func PasswordResetLinkCreated(adminID, userID int64) Event {
	return Event{
		eventType: TypeUserPasswordResetLinkCreated,
		actorID:   adminID,
		subjectID: userID,
		payload:   passwordResetLinkCreatedPayload{},
	}
}

type passwordResetCompletedPayload struct{}

// PasswordResetCompleted is the user of userID choosing a new password through a reset link, which
// revoked their sessions.
func PasswordResetCompleted(userID int64) Event {
	return Event{
		eventType: TypePasswordResetCompleted,
		actorID:   userID,
		payload:   passwordResetCompletedPayload{},
	}
}

type userDeletionRequestedPayload struct{}

// UserDeletionRequested is the user of actorID, themselves or an admin, requesting the deletion of
// the account of userID, which disabled it and revoked its sessions.
func UserDeletionRequested(actorID, userID int64) Event {
	return Event{
		eventType: TypeUserDeletionRequested,
		actorID:   actorID,
		subjectID: userID,
		payload:   userDeletionRequestedPayload{},
	}
}

type userDeletionCompletedPayload struct{}

// UserDeletionCompleted is the system having removed the account of userID and their data. It
// outlives the user, as every event does.
func UserDeletionCompleted(userID int64) Event {
	return Event{
		eventType: TypeUserDeletionCompleted,
		subjectID: userID,
		payload:   userDeletionCompletedPayload{},
	}
}

type backupCreatedPayload struct {
	Reason string `json:"reason"`
	File   string `json:"file"`
}

// BackupCreated is a backup of the instance, made for reason into the archive named file. It has no
// actor: the command line has no user, and the schedule and the migrations are the system.
func BackupCreated(reason, file string) Event {
	return Event{
		eventType: TypeBackupCreated,
		payload:   backupCreatedPayload{Reason: reason, File: file},
	}
}

// BackupCreatedBy is a backup of the instance that the admin of actorID asked for, made for reason
// into the archive named file.
func BackupCreatedBy(actorID int64, reason, file string) Event {
	event := BackupCreated(reason, file)
	event.actorID = actorID

	return event
}

type backupDownloadedPayload struct {
	File string `json:"file"`
}

// BackupDownloaded is the download of the archive named file by the admin of actorID.
func BackupDownloaded(actorID int64, file string) Event {
	return Event{
		eventType: TypeBackupDownloaded,
		actorID:   actorID,
		payload:   backupDownloadedPayload{File: file},
	}
}

type backupRestoredPayload struct {
	File string `json:"file"`
}

// BackupRestored is the restore of the archive named file, which replaced the database. It has no
// actor: the command line has no user.
func BackupRestored(file string) Event {
	return Event{
		eventType: TypeBackupRestored,
		payload:   backupRestoredPayload{File: file},
	}
}

// TokenRejection is why a request with a known API token was rejected.
type TokenRejection string

// The reasons of a rejected token.
const (
	TokenRevoked      TokenRejection = "revoked"
	TokenExpired      TokenRejection = "expired"
	TokenUserDisabled TokenRejection = "user_disabled"
)

type tokenRejectedPayload struct {
	ID     int64          `json:"id"`
	Reason TokenRejection `json:"reason"`
}

// TokenRejected is a request with the API token of tokenID, owned by the user of userID, rejected
// for reason. It has no actor: whoever sent the token is unknown. Its bursts are aggregated on the
// token and the reason, whatever the client IP, so that an automation that retries a revoked token
// fills one row.
func TokenRejected(userID, tokenID int64, reason TokenRejection) Event {
	return Event{
		eventType:      TypeTokenRejected,
		subjectID:      userID,
		aggregationKey: "token " + strconv.FormatInt(tokenID, 10) + " " + string(reason),
		payload:        tokenRejectedPayload{ID: tokenID, Reason: reason},
	}
}

type apiTokenCreatedPayload struct {
	ID     int64              `json:"id"`
	Name   string             `json:"name"`
	Scopes []store.TokenScope `json:"scopes"`
}

// APITokenCreated is the user of userID creating the API token of tokenID, named name, with
// scopes. The payload never holds the token.
func APITokenCreated(userID, tokenID int64, name string, scopes []store.TokenScope) Event {
	return Event{
		eventType: TypeTokenCreated,
		actorID:   userID,
		payload:   apiTokenCreatedPayload{ID: tokenID, Name: name, Scopes: scopes},
	}
}

type apiTokenRevokedPayload struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// APITokenRevoked is the user of userID revoking their API token of tokenID, named name.
func APITokenRevoked(userID, tokenID int64, name string) Event {
	return Event{
		eventType: TypeTokenRevoked,
		actorID:   userID,
		payload:   apiTokenRevokedPayload{ID: tokenID, Name: name},
	}
}

type importStartedPayload struct {
	ID     int64        `json:"id"`
	Origin store.Origin `json:"origin"`
}

// ImportStarted is a job starting the import of importID of the user of userID, from origin.
func ImportStarted(userID, importID int64, origin store.Origin) Event {
	return Event{
		eventType: TypeImportStarted,
		actorID:   userID,
		payload:   importStartedPayload{ID: importID, Origin: origin},
	}
}

// importCounters is the JSON of the total counters of an import, every counter given. Counters
// count records, never hold a value.
type importCounters struct {
	Received    int64 `json:"received"`
	Inserted    int64 `json:"inserted"`
	Updated     int64 `json:"updated"`
	Duplicates  int64 `json:"duplicates"`
	Blocked     int64 `json:"blocked"`
	Invalid     int64 `json:"invalid"`
	Unsupported int64 `json:"unsupported"`
	Suspicious  int64 `json:"suspicious"`
	Warnings    int64 `json:"warnings"`
	Deleted     int64 `json:"deleted"`
	NotFound    int64 `json:"notFound"`
}

type importEndedPayload struct {
	ID       int64          `json:"id"`
	Origin   store.Origin   `json:"origin"`
	Counters importCounters `json:"counters"`
}

// importEnded is the end of the import of importID of the user of userID, from origin, with the
// total counters of its report, as an event of eventType.
func importEnded(eventType string, userID, importID int64, origin store.Origin, counters store.ImportCounters) Event {
	return Event{
		eventType: eventType,
		actorID:   userID,
		payload:   importEndedPayload{ID: importID, Origin: origin, Counters: importCounters(counters)},
	}
}

// ImportCompleted is the import of importID of the user of userID, from origin, ending completed
// with the total counters of its report.
func ImportCompleted(userID, importID int64, origin store.Origin, counters store.ImportCounters) Event {
	return importEnded(TypeImportCompleted, userID, importID, origin, counters)
}

// ImportFailed is the import of importID of the user of userID, from origin, ending failed with the
// total counters of its report.
func ImportFailed(userID, importID int64, origin store.Origin, counters store.ImportCounters) Event {
	return importEnded(TypeImportFailed, userID, importID, origin, counters)
}

// ImportCancelled is the import of importID of the user of userID, from origin, ending cancelled
// with the total counters of its report.
func ImportCancelled(userID, importID int64, origin store.Origin, counters store.ImportCounters) Event {
	return importEnded(TypeImportCancelled, userID, importID, origin, counters)
}

// DeletedScope is the scope of a deletion, as data.deleted names it: its source, 0 for none, the key
// of its type, empty for none, and the bounds of its time range, each zero when unbounded.
type DeletedScope struct {
	SourceID int64
	Type     string
	From     time.Time
	To       time.Time
}

// DeletedData is a deletion, as data.deleted names it: its scope, nil for a deletion of records,
// whether it blocks what it removes from future imports, and its counts. It never holds the ids of
// records or values.
type DeletedData struct {
	Scope    *DeletedScope
	Block    bool
	Samples  int64
	Workouts int64
}

type dataDeletedPayload struct {
	Target   string `json:"target"`
	SourceID int64  `json:"sourceId,omitempty"`
	Type     string `json:"type,omitempty"`
	From     string `json:"from,omitempty"`
	To       string `json:"to,omitempty"`
	Block    bool   `json:"block"`
	Samples  int64  `json:"samples"`
	Workouts int64  `json:"workouts"`
}

// DataDeleted is the user of userID deleting deleted: the records of a deletion of records, or the
// scope of a deletion of a scope, a member left out when the scope has none, with its bounds as RFC
// 3339 instants in UTC, and the counts of what it removed, or of what its scope matched.
func DataDeleted(userID int64, deleted DeletedData) Event {
	payload := dataDeletedPayload{
		Target:   "records",
		Block:    deleted.Block,
		Samples:  deleted.Samples,
		Workouts: deleted.Workouts,
	}

	if scope := deleted.Scope; scope != nil {
		payload.Target = "scope"
		payload.SourceID = scope.SourceID
		payload.Type = scope.Type
		payload.From = instant(scope.From)
		payload.To = instant(scope.To)
	}

	return Event{eventType: TypeDataDeleted, actorID: userID, payload: payload}
}

// BlockRule is a block rule, as block_rule.created and block_rule.removed name it: its id, level and
// origin, its source, 0 for none, the key of its type, empty for none, and the bounds of its time
// range, each zero when unbounded. The events name a record rule by its id, level and origin only,
// never by its record.
type BlockRule struct {
	ID       int64
	Level    store.BlockLevel
	SourceID int64
	Type     string
	From     time.Time
	To       time.Time
	Origin   store.BlockOrigin
}

type blockRulePayload struct {
	ID       int64  `json:"id"`
	Level    string `json:"level"`
	SourceID int64  `json:"sourceId,omitempty"`
	Type     string `json:"type,omitempty"`
	From     string `json:"from,omitempty"`
	To       string `json:"to,omitempty"`
	Origin   string `json:"origin"`
}

// BlockRuleCreated is the user of userID creating rule, without deleting anything or with the
// existing data of its scope deleted.
func BlockRuleCreated(userID int64, rule BlockRule) Event {
	return Event{eventType: TypeBlockRuleCreated, actorID: userID, payload: blockRulePayloadOf(rule)}
}

// BlockRuleRemoved is the user of userID removing rule.
func BlockRuleRemoved(userID int64, rule BlockRule) Event {
	return Event{eventType: TypeBlockRuleRemoved, actorID: userID, payload: blockRulePayloadOf(rule)}
}

type instanceSettingsChangedPayload struct {
	Keys []string `json:"keys"`
}

// InstanceSettingsChanged is the admin of adminID changing the instance settings of keys, named by
// their keys and never by their values.
func InstanceSettingsChanged(adminID int64, keys []string) Event {
	return Event{
		eventType: TypeInstanceSettingsChanged,
		actorID:   adminID,
		payload:   instanceSettingsChangedPayload{Keys: keys},
	}
}

// blockRulePayloadOf returns the payload of rule: its level by its name in the API, a member left out
// when the rule has none, its bounds as RFC 3339 instants in UTC, and a record rule with its id,
// level and origin only.
func blockRulePayloadOf(rule BlockRule) blockRulePayload {
	payload := blockRulePayload{ID: rule.ID, Level: rule.Level.Name(), Origin: string(rule.Origin)}

	if rule.Level == store.BlockRecord {
		return payload
	}

	payload.SourceID = rule.SourceID
	payload.Type = rule.Type
	payload.From = instant(rule.From)
	payload.To = instant(rule.To)

	return payload
}

// instant returns t as an RFC 3339 instant in UTC, or an empty string for the zero time.
func instant(t time.Time) string {
	if t.IsZero() {
		return ""
	}

	return t.UTC().Format(time.RFC3339Nano)
}

// Record appends event to repo, with the client of ctx. For the event to commit with the action it
// describes, repo is tx.AuditEvents() inside the WithTx of that action.
func Record(ctx context.Context, repo store.AuditEventsRepository, event Event) error {
	if event.eventType == "" {
		return errors.New("record audit event: event not built by a constructor")
	}

	payload, err := json.Marshal(event.payload)
	if err != nil {
		return fmt.Errorf("encode audit event of type %q: %w", event.eventType, err)
	}

	meta := MetaFrom(ctx)

	var clientIP string
	if meta.IP.IsValid() {
		clientIP = meta.IP.String()
	}

	// An IP never holds a space, so that the key of a subject cannot be the one of another IP.
	var aggregationKey string

	switch {
	case event.aggregationKey != "":
		aggregationKey = event.aggregationKey
	case !event.aggregateOnClientIP || clientIP == "":
	case event.subjectID != 0:
		aggregationKey = clientIP + " user " + strconv.FormatInt(event.subjectID, 10)
	default:
		aggregationKey = clientIP
	}

	_, err = repo.Append(ctx, store.NewAuditEvent{
		ActorID:        event.actorID,
		SubjectID:      event.subjectID,
		Type:           event.eventType,
		ClientIP:       clientIP,
		UserAgent:      meta.UserAgent,
		Payload:        payload,
		AggregationKey: aggregationKey,
	})
	if err != nil {
		return fmt.Errorf("record audit event: %w", err)
	}

	return nil
}
