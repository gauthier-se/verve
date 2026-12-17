# Audit log

- **Status:** Planned
- **Milestone:** M1
- **Related:** [Accounts and administration](accounts-and-administration.md), [Local accounts and sessions](auth-local-accounts-and-sessions.md), [Deletion and block rules](data-deletion-and-block-rules.md)

## Summary

An append-only record of security-relevant and data management events: logins, token changes, imports, deletions, admin actions. It helps users understand what happened to their account and admins investigate problems, without storing health values.

## User stories

- As a user, I want to see recent logins and token changes on my account.
- As an admin, I want to know who changed instance settings or disabled an account.
- As a user, I want to know when data was deleted and by which action.

## Scope

### In scope

- Event recording, retention, user and admin views.

### Out of scope

- Logging reads of health data.
- Renaming and merging sources, and changing source priorities: they change how data is shown, not who can reach it or what is kept.
- Export to external SIEM (future).

## Functional requirements

- **FR-1**: Each event stores: timestamp, actor (user id or `system`), subject user id when relevant, event type, client IP, user agent, and a small JSON payload with non-sensitive details.
- **FR-2**: Recorded event types include:
  - authentication: login success, login failure, logout, session revoked, password changed, password reset requested and completed, TOTP enabled, disabled and recovery code used, OIDC account linked and unlinked,
  - tokens: created, revoked, rejected because revoked, expired or user disabled,
  - data: import started, completed, failed, cancelled, data deleted (scope and counts), block rule created and removed, export created and downloaded, account deletion requested and completed,
  - administration: user created by the setup or the command line, user invited, enabled, disabled, role changed, password reset link generated, 2FA reset, instance setting changed, backup created, downloaded and restored.
- **FR-3**: Payloads never contain health values, passwords, tokens, session ids or secret settings values.
- **FR-4**: Users see events where they are the actor or the subject, in their security page.
- **FR-5**: Admins see all events with filters (type, actor, subject, date range).
- **FR-6**: Retention: 365 days by default, configurable. Purge runs as a periodic job.

  | Variable | YAML key | Default | Purpose |
  |---|---|---|---|
  | `VERVE_AUDIT_RETENTION_DAYS` | `audit.retention_days` | `365` | Days an event is kept, a whole number from 1 to 36500 (100 years) |

  The recurring job `audit.purge` runs daily and removes the events older than the retention period, in batches of at most 5,000 per transaction so that it never holds the writer for long. An event exactly as old as the retention period is kept, and the next purge removes it. An aggregated row is older than the retention period once its last event (`last_at`) is: it is kept while it holds a recent event, so a burst that never goes quiet keeps its row, older events included, for as long as it lasts.
- **FR-7**: Events are append-only through the application. There is no endpoint to edit or delete individual events.
- **FR-8**: Failed login events for unknown usernames are recorded with the attempted username truncated to 64 characters and without linking to a user. A failed login for an existing username or email has its user as subject, so that the user sees the attempts on their account.

## UX notes

- The category of an event is the prefix of its type, each with its own icon: `auth`, `user`, `token`, `import`, `data`, `block_rule`, `backup` and, from M2, `instance`. Every type is translated, such as `auth.login_failed` as "Failed login", and a type that the web app does not know, from a newer server, shows as is with a neutral icon. The icon is labeled with the name of its category for assistive technologies, or "Other" for a type that the web app does not know. Times are shown in the timezone of the user, and an aggregated event shows its count and its last occurrence. An event without actor shows the system, except a failed login (`auth.login_failed`) and a rejected API token (`token.rejected`), whose sender is unknown rather than the system: they name no actor.
- User view: "Security activity" list in the account settings, `/settings/security` ([Accounts and administration](accounts-and-administration.md), UX notes), with icons per category, newest first, from `GET /api/v1/account/audit`. Each event shows its category icon, its translated type, its time, the other user it involves when there is one ("By root" for another actor, "About bob" for another subject, "a deleted user" for a user who no longer exists), or the system, and its client IP, browser and device when it has them. A user without events reads that there is none. More events load from `nextCursor` at the end of the list.
- Admin view: TanStack Table with filters and pagination, `/admin/audit`, from `GET /api/v1/admin/audit`. Each row shows the time of the event, the icon of its category and its translated type, its actor, its subject, its client IP and, for an aggregated event, its count and last occurrence. A deleted user shows as deleted, and an event of the system, without actor, shows the system as its actor, while a failed login and a rejected API token show no actor. More events load from `nextCursor`, with the same filters.
  - Its filters are a type, picked from the list of translated types grouped by category, an actor and a subject, each picked by username among the users of `GET /api/v1/admin/users`, whose pages load one after the other, and a period of a first and a last day, both included. They are native controls of the browser, usable with the keyboard and the pickers of phones.
  - The filters live in the typed search params of the page, so that a reload or a shared link keeps them: `type`, `actor` and `subject` (user ids), and `from` and `to`, the first and the last day as `YYYY-MM-DD`. The app sends `from` at the start of the first day and `to` at the start of the day after the last, in the timezone of the admin (of the browser while the admin has none), the first instant of the day when the clocks skip midnight. A param that is not valid, or a last day before the first, is left out. A user of the search params whom the instance no longer has shows as deleted in their filter, or by id while the users cannot be loaded, which the filters then say.
  - The pickers offer no last day before the first, and no first day after the last: a day typed outside the range is not taken, and the field says why. A button clears the filters while any is set, which lists every event again. Filters that match nothing say so, and so does an instance without events.

## Data and API notes

- `audit_events` table indexed by time, actor and subject, without foreign keys, since events outlive users.
- Events are built only by the constructors of `internal/audit`, whose payloads are closed lists of fields. A table test checks every constructor against the sensitive keys of `internal/logging`, the one definition of that rule.
- `audit.Record` runs on `tx.AuditEvents()` inside the `WithTx` of the action, so that an event commits or rolls back with it.
- The client IP and the user agent, truncated to 256 characters, come from the request context. They are empty for jobs and CLI commands.
- A constructor can make its event aggregatable by giving it an aggregation key: the client IP for failed logins, so that trying many usernames does not escape aggregation, together with the user for a login that exists, so that a row never counts the attempts on another account than the one it names, and the token and the reason for rejected API tokens. `Append` counts and writes in one writer transaction.
- The authentication events of the password login:
  - `auth.login_succeeded`: the user as actor, and the login method in the payload, such as `{"method": "password"}`.
  - `auth.login_failed`: no actor, the user of the login as subject, or none for a login that no user has (FR-8), and the attempted login in the payload, `{"attempted": "..."}`.
  - `auth.logout`: the user as actor and an empty payload. A logout without a valid session records nothing.
  - `auth.password_changed`: the user as actor and an empty payload. The other sessions that the change revokes record no event of their own. A wrong current password records nothing: it counts in the login rate limit instead.
  - `auth.session_revoked`: the user as actor, and the number of sessions revoked in the payload, `{"revoked": 1}` for one session. A revocation of the other sessions when there are none records nothing.
- The creation of an API token, `token.created`: the user as actor, no subject, and the id, the name and the scopes of the token in the payload, `{"id": 3, "name": "Health Auto Export", "scopes": ["ingest"]}`, never the token. Its revocation, `token.revoked`: the user as actor, no subject, and the id and the name of the token, `{"id": 3, "name": "Health Auto Export"}`. Both record the client of their request. A rejected creation and the revocation of a token already revoked record nothing. See [API tokens](api-tokens.md).
- A request with a known API token that is rejected, `token.rejected`: no actor, since whoever sent the token is unknown, the owner of the token as subject, and the token id and the reason in the payload, `{"id": 3, "reason": "revoked"}`, `"reason": "expired"` or `"reason": "user_disabled"`, with the client of the request. Its bursts are aggregated on the token and the reason, whatever the client IP, so that an automation retrying a revoked token fills one row. An unknown token records nothing. See [API tokens](api-tokens.md).
- The creation of a user, `user.created`: no actor, since no user acted (the setup comes before any user, the command line has none, and the invitee is not a user before accepting), the new user as subject, and their role and where they were created from in the payload, `{"role": "admin", "source": "setup"}`, `"source": "cli"` or `"source": "invitation"`. The setup and the accepted invitation record the client of their request. A rejected setup or accept records nothing.
- An invitation, `user.invited`: the admin as actor, no subject, since the user does not exist until the invitation is accepted, and the invited username and role in the payload, `{"username": "bob", "role": "member"}`.
- The administration of an account, `user.disabled`, `user.enabled`, `user.role_changed` and `user.password_reset`: the admin as actor, or the system for the command line, the user as subject, and an empty payload, except for a role change, whose payload has the former and the new role, `{"from": "member", "to": "admin"}`. The API records the client of its request. A change that the user already has records nothing.
- A password reset link, `user.password_reset_link_created`: the admin as actor, the user as subject and an empty payload. Its use, `auth.password_reset_completed`: the user as actor, no subject and an empty payload, like `auth.password_changed`. Both record the client of their request. A rejected reset records nothing.
- An account deletion, `user.deletion_requested`: the user who asked as actor, themselves or an admin, the user as subject and an empty payload, with the client of the request. Its end, `user.deletion_completed`: no actor, since the job of the system removes the account, the user as subject and an empty payload, recorded once, in the transaction that removes the user. The events about the user stay, as for any deleted user.
- A backup, `backup.created`: no actor, since the command line has no user and the schedule and the migrations are the system, except for a manual backup asked for through the API, whose admin is the actor, recorded by its job and therefore without the client of the request, no subject, and the reason and the file name of the archive in the payload, `{"reason": "manual", "file": "verve-0.4.0-20261110T140305Z-manual.tar.zst"}`. It is recorded once the archive is in place, and a failure to record it removes the archive. A pre-migration backup is the exception: its event is recorded once the migrations are applied, since the schema before them may not hold it, and a failure to record it fails the command but keeps the archive, the way back from the migrations already applied. When a migration fails, the archive stays and no event is recorded. A pre-restore backup records its event in the restored database, once its migrations are applied, since the database it holds is the one the restore replaces. See [Backups](backups.md).
- The download of a backup, `backup.downloaded`: the admin as actor, no subject, and the file name of the archive in the payload, `{"file": "verve-0.4.0-20261110T140305Z-manual.tar.zst"}`, with the client of the request. It is recorded before the archive is sent, so a download cut short is recorded too. See [Backups](backups.md).
- A restore, `backup.restored`: no actor, since the command line has no user, no subject, and the file name of the archive restored in the payload, `{"file": "verve-0.4.0-20261110T140305Z-manual.tar.zst"}`. It is recorded in the restored database once its migrations are applied, after the `backup.created` of the pre-restore backup. See [Backups](backups.md).
- The events of an import, `import.started`, `import.completed`, `import.failed` and `import.cancelled`: the user of the import as actor, no subject, and the import id and origin in the payload, with the counters of the report for the last three, never values. When each is recorded is in [Ingestion pipeline](ingestion-pipeline.md), Data and API notes.
- A deletion of data, `data.deleted`: the user as actor, no subject, and the target and its counts in the payload, `{"target": "scope", "sourceId": 3, "type": "body_mass", "from": "2019-01-01T00:00:00Z", "to": "2022-01-01T00:00:00Z", "block": true, "samples": 1284, "workouts": 0}`, a member of the scope left out when it has none, or `{"target": "records", "block": true, "samples": 3, "workouts": 0}`, never the ids of records or values. It is recorded in the transaction of the request, with its client. For a scope, which a job removes, the counts are those that the scope matched then, and the job records nothing. See [Deletion and block rules](data-deletion-and-block-rules.md).
- A block rule, `block_rule.created` and `block_rule.removed`: the user as actor, no subject, and the rule in the payload, `{"id": 5, "level": "sourceAndType", "sourceId": 3, "type": "body_mass", "from": "2019-01-01T00:00:00Z", "to": "2022-01-01T00:00:00Z", "origin": "manual"}`, a member left out when the rule has none, and a record rule with its id, level and origin only, with the client of the request. The rules that a deletion creates record no `block_rule.created`, since its `data.deleted` says `"block": true`. A rule created with existing data deleted records `block_rule.created`, then `data.deleted` with `"block": true`.
- A change of the instance settings (M2), `instance.settings_changed`: the admin as actor, no subject, and the keys of the settings it changed in the payload, `{"keys": ["default_language"]}`, in the order of the instance settings page, never their values, with the client of the request, in the transaction of the change. A request that changes no value records nothing, even when it changes the origin of a value ([Accounts and administration](accounts-and-administration.md) FR-14).
- Endpoints, paginated as described in [Architecture](../architecture.md#pagination), newest first by first occurrence, then by id:
  - `GET /api/v1/account/audit`: the events whose actor or subject is the user of the session (FR-4). An admin also gets only their own events here.
  - `GET /api/v1/admin/audit`: every event, for admins only (403 `forbidden` for a member), with the filters `type`, `actor` and `subject` (user ids, so the events of the system are found by their type), `from` and `to` (RFC 3339 times), which combine (FR-5). An aggregated event is in the time range while one of its occurrences is: its first one before `to`, and its last one at or after `from`. A `to` that is not after `from` answers 422 `validation_failed`.
- An event has `id`, `occurredAt`, `type`, `actor` (left out for the system), `subject` (left out when there is none), `clientIp` and `userAgent` (left out outside requests), `browser` and `device`, `payload`, `count` and `lastAt`. `browser` and `device` are read from the user agent as for a session ([Local accounts and sessions](auth-local-accounts-and-sessions.md), Data and API notes), each left out when unknown, so that the web app parses no user agent. `count` is above 1 for an aggregated event, whose `lastAt` is the time of its last occurrence. Otherwise `lastAt` is `occurredAt`.
- `actor` and `subject` have the `id` and the `username` of the user, and `deleted`: the event of a user who no longer exists stays listed with `deleted: true` and without a username.

## Edge cases

- Bursts of failed logins (brute force): events are recorded but aggregated after a threshold to avoid filling the table. Once 20 events of the same type and aggregation key happened in the last 10 minutes, the next one increments the `count` and updates the `last_at` of their latest row instead of adding one. The events of a row count as recent while its `last_at` is, so a burst whose latest row holds 20 events goes on until a quiet period of 10 minutes. Another event type is never aggregated with it, nor, for a failed login, another client IP or another user, nor, for a rejected API token, another token or another reason.
- Deleted user: their events are kept with the user id, displayed as "deleted user".

## Acceptance criteria

- [ ] Every event type listed in FR-2 is recorded by the corresponding action.
- [ ] No audit payload contains a health value or a secret.
- [ ] Retention purge removes only events older than the configured period.

## Future ideas

- Syslog or webhook forwarding of audit events.
