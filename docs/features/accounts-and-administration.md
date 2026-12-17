# Accounts and administration

- **Status:** Planned
- **Milestone:** M1 (FR-7 in M3, FR-14 in M2)
- **Related:** [Local accounts and sessions](auth-local-accounts-and-sessions.md), [API tokens](api-tokens.md), [Audit log](audit-log.md), [OIDC](auth-oidc.md)

## Summary

Verve is multi-user for a household. Each user's health data is isolated. An admin creates accounts by invitation (no public sign-up), manages instance settings and sees technical metadata, but cannot see other users' health data.

## User stories

- As the person installing Verve, I want to create the first admin account securely.
- As an admin, I want to invite my partner so they get their own account and their own data.
- As a member, I want my health data to stay private from the admin.
- As a user, I want to delete my account and all my data.

## Scope

### In scope

- First-run setup.
- Invitations, roles, disabling and deleting accounts.
- Admin views with metadata only.
- Instance settings page (M2).
- Self-service account deletion.

### Out of scope

- Public sign-up.
- Sharing data between accounts (future).
- Admin access to other users' health data, including "impersonation".

## Functional requirements

- **FR-1**: When no user exists, `serve` prints a setup token at startup. The `/setup` page requires this token to create the first admin. This prevents someone else on the network from claiming the instance first.
  - Output: one dedicated line on stderr, where `serve` writes its logs, containing the link `<VERVE_PUBLIC_URL>/setup#<token>`, or the path `/setup#<token>` to append to the server address when `VERVE_PUBLIC_URL` is not set. The line is written directly to stderr, outside the `slog` handler: it is plain text in both log formats, printed whatever `VERVE_LOG_LEVEL`, and the token is never a log attribute. Under a key that the redaction of [Observability](platform-observability.md) FR-4 hides, such as `setup_token`, it would be written as `[REDACTED]`. This line is the only exception to the rule that logs never contain tokens.

    The line is written once the migrations are applied, before the server is ready:

    ```text
    Create the first admin at https://verve.example.com/setup#<token>
    Create the first admin at /setup#<token> on the address of this server
    ```
  - Validity: the token is random (256 bits), held in memory only and never stored: the server keeps only its SHA-256 hash, and compares the hash of a submitted token with it in constant time. It stops being valid as soon as a user exists, whether created through `/setup` or with `verve user create --admin` (FR-2), and when the process stops. A setup request that finds a user, or creates one, drops the token from memory, so it does not become valid again if no user is left later. Each start while no user exists generates and prints a new token. Once a user exists, `serve` prints no setup line.
  - Use: the link carries the token in the URL fragment, never in the path or query string, and the SPA handles it like the invitation link of FR-4. When the fragment is empty, the page asks for the token.
- **FR-2**: Alternatively, the first admin can be created with `verve user create --admin <username>`, which disables the setup page. The command works while `serve` runs: it opens the database in shared mode (see [Single binary](platform-single-binary.md) FR-7). On a terminal, it asks the password twice without echo and fails with `passwords do not match` when they differ. With `--password-stdin`, it reads the password from stdin instead, without its final newline. Without a terminal or `--password-stdin`, it fails and says to pass the flag. It applies the username rules and the password policy of [Local accounts and sessions](auth-local-accounts-and-sessions.md) FR-2, with a message saying what to change. Without `--admin`, it creates a member.
- **FR-3**: Roles: `admin` and `member`. Admins have all member capabilities for their own data plus administration.
- **FR-4**: Admins invite users by creating an invitation (username, optional email, role). Verve produces a single-use invitation link valid for 72 hours, which the admin copies or sends by email when SMTP is configured. The invitee chooses their own password through the link. The link carries its token in the URL fragment, never in the path or query string: `<VERVE_PUBLIC_URL>/invite#<token>`, for example `https://verve.example.com/invite#<token>`. The SPA reads the token from the fragment and removes the fragment from the address bar with `history.replaceState` right away, before sending any request, so that the token does not stay in the address bar or in the history entry. It keeps the token in memory only (component state, never `sessionStorage` or `localStorage`) and sends it to the API in a request body (see the security baseline in [Architecture](../architecture.md#security-baseline)).
- **FR-5**: Admins can disable and re-enable accounts. Disabling revokes all sessions and makes all API tokens of that user fail until re-enabled.
- **FR-6**: Admins can generate a single-use password reset link for a user (valid 24 hours). The admin never sets or sees the password. Like the invitation link, it carries its token in the URL fragment, `<VERVE_PUBLIC_URL>/reset-password#<token>`, and the SPA handles it as in FR-4: it removes the fragment from the address bar with `history.replaceState` right after reading the token, before sending any request, keeps the token in memory only and sends it to the API in a request body.
- **FR-7** (M3): Self-service password reset by email is available when SMTP is configured (see [Notifications](notifications.md)). The emailed link is a password reset link as described in FR-6.
- **FR-8**: Admins can promote and demote users. The last active admin cannot be demoted, disabled or deleted.
- **FR-9**: The admin user list shows metadata only: username, email, role, status, created date, last login, number of samples, storage used, last ingestion per origin. No health values, charts or plans of other users.
  - The storage used is an estimate, since SQLite cannot measure the storage of one user: the sample count of the user from `sample_stats` times a fixed average row size, indexes included, measured on the synthetic export, plus the exact size of the encoded routes of the user. Routes are the only rows of variable size that matter, so the estimate costs nothing on the write path. The UI shows it as approximate.
- **FR-10**: The storage layer exposes no operation that reads another user's health data, so the restriction does not rely on the UI alone.
- **FR-11**: A user can delete their own account after re-entering their password (or re-authenticating through OIDC). Deletion removes all their data: samples, workouts, aggregates, plans, dashboards, tokens, sessions, uploads, exports, notifications settings. Audit events about the deletion are kept without health content.
- **FR-12**: An admin can delete another user's account with a confirmation that requires typing the username.
- **FR-13**: Account deletion runs as a background job and reports completion. The account is disabled immediately.
- **FR-14** (M2): The instance settings page groups admin-managed settings: general (public URL warning, default language), map, SMTP, backups, OIDC, proxy header, 2FA enforcement. A group appears with the feature it configures, so the page ships with its first group, the default language of [User preferences and profile](user-preferences-and-profile.md). M1 has nothing to edit there: the public URL comes from the environment, and its warning is a status warning of the admin pages ([Configuration and deployment](platform-configuration-and-deployment.md) FR-6), while the schedule and the retention of backups come from the environment too ([Backups](backups.md) FR-2, FR-3).
  - A setting has its default, an admin value, stored in the `instance_settings` table and applied without restart, or a value of the environment. A value set by an environment variable or the YAML file wins over the admin value, and the page shows it read only with the name of its variable, so that a declarative deployment stays the truth.
  - The general group holds `default_language`, `en` or `fr`, `en` by default, without variable: the page and the setup wizard set it. It is the default language of [Internationalization](platform-i18n.md) FR-5, which `GET /api/v1/meta` answers as `defaultLanguage`. The group also shows the public URL, read only, since only the environment sets it (`VERVE_PUBLIC_URL`, or `public_url` in the YAML file).
  - Each change records `instance.settings_changed` in the [Audit log](audit-log.md), with the keys it changed and never their values. A request that changes no value records nothing: the value a setting already has, `null` for a setting without an admin value, or an admin value equal to the default, which changes the origin only, whether stored or removed.

## UX notes

- Setup wizard: setup token, admin account, timezone, then a short guide to importing data, which links to the upload page of [XML import](ingestion-xml-import.md). In M2, a step asks the admin their language and unit system, saved as their preferences ([User preferences and profile](user-preferences-and-profile.md) FR-1, FR-2) with the week start of the browser locale (FR-4 there), and the language becomes the default language of the instance (FR-14).
  - The token step appears when the link gave no token. It accepts the token or the whole link, as the server log prints it. When the server answers `setup_token_invalid`, the wizard comes back to this step with the message, and keeps what the user entered for the admin account.
  - The admin account step asks the password twice, and checks that both match before sending the request. Its errors are translated from their code, and `setup_completed` links to the login page.
  - The timezone step proposes the timezone of the browser, so that the first login does not ask for it again.
  - The steps and the token live in the memory of the page, never in `localStorage`, `sessionStorage` or the history state. A reload before the admin exists starts again from the token step, and a reload after it goes to the login page.
- With a session, the Settings entry of the navigation ([PWA and mobile](pwa-and-mobile.md) FR-2) links to `/settings`, which goes to `/settings/account`. The settings pages share one layout, whose navigation lists, in this order:

  | Page | Path | Feature |
  |---|---|---|
  | Account | `/settings/account` | This file, [Local accounts and sessions](auth-local-accounts-and-sessions.md), and in M1 [User preferences and profile](user-preferences-and-profile.md) |
  | Preferences (M2) | `/settings/preferences` | [User preferences and profile](user-preferences-and-profile.md) |
  | Sessions | `/settings/sessions` | [Local accounts and sessions](auth-local-accounts-and-sessions.md) |
  | Security activity | `/settings/security` | [Audit log](audit-log.md) |
  | API tokens | `/settings/tokens` | [API tokens](api-tokens.md) |
  | Sources | `/settings/sources` | [Deduplication and source priority](data-deduplication-and-source-priority.md) |
  | Source priorities | `/settings/priorities` | [Deduplication and source priority](data-deduplication-and-source-priority.md) |
  | Block rules | `/settings/block-rules` | [Deletion and block rules](data-deletion-and-block-rules.md) |
  | Health Auto Export | `/settings/health-auto-export` | [Health Auto Export endpoint](ingestion-health-auto-export.md) |

  The navigation is a side list on large screens, from the `lg` breakpoint, and below it a menu at the top of the page, so that on a tablet the page keeps its room beside the sidebar of the app. It marks the current page, or the page that a page below it belongs to, such as Source priorities for `/settings/priorities/body_mass`. A path under `/settings` that no page has shows the not-found page inside the layout. The pages of later milestones join this list, as Preferences does in M2.
- Account page, `/settings/account`: the username, the email and the role, then these parts:
  - the password change of [Local accounts and sessions](auth-local-accounts-and-sessions.md) (UX notes),
  - in M1, the timezone of [User preferences and profile](user-preferences-and-profile.md) FR-3, which moves to the Time section of the preferences page in M2, with the travel suggestion (UX notes and edge cases there),
  - the account deletion (FR-11), behind a confirmation dialog that says that every sample, workout, route, import, source, token and session of the account will be removed, and asks the password. On `202`, the app clears the data it cached for the account and goes to the login page, which says that the account is being deleted. `last_admin` (FR-8), `invalid_credentials` and the other errors are translated from their code, and `rate_limited` tells how long to wait, from `Retry-After`.
- Admin area is a separate section in navigation, visible only to admins. Its pages are under `/admin`, and a member who opens one gets the not-found page. They share one layout, whose navigation lists Users (`/admin/users`), Audit log (`/admin/audit`), Failed jobs (`/admin/jobs`) and Backups (`/admin/backups`), and `/admin` goes to `/admin/users`. For an admin, a path under `/admin` that no page has shows the not-found page inside the layout. Every admin page shows the status warnings of [Configuration and deployment](platform-configuration-and-deployment.md) FR-6 at its top, and the Admin entry of the navigation carries a warning mark while there is one, and so does the More tab on a phone. The instance settings page of FR-14, `/admin/settings`, joins the list in M2, after Backups.
- Instance settings page (M2), `/admin/settings`: the groups of `GET /api/v1/admin/settings`, each saved on its own, a setting of the environment shown read only with the name of its variable (FR-14). The general group shows:
  - the public URL, read only from `VERVE_PUBLIC_URL`, and when it is missing, a field that reads as not set with the status warning `public_url_missing` of [Configuration and deployment](platform-configuration-and-deployment.md) FR-6 next to it,
  - the default language (FR-14).

  `setting_locked` and the codes of the settings are translated from their code, next to their field.
- Users page, `/admin/users`: the users of `GET /api/v1/admin/users`, newest first, in a table with their username, email, translated role and status (`deleting` reads as being deleted), creation date, last login, number of samples, storage used, marked as approximate, active tokens and the last import of each origin, with its translated origin. Dates are in the timezone of the admin, and a user who never logged in, or never imported, reads as never. More users load from `nextCursor` at the end of the table. On a phone, the table scrolls on its own.
- Invite dialog, on the users page: a username, an optional email and a role, member by default, sent to `POST /api/v1/admin/invitations`. `username_taken`, `username_invalid`, `email_taken` and `email_invalid` show translated next to their field, until the field changes, and the dialog keeps what was entered. The created invitation shows its link once, with a copy button, and says that the link works once and expires after 72 hours. A link given as a path, without `VERVE_PUBLIC_URL`, gets the origin of the page in front. Where the browser gives no clipboard, the dialog says to copy the link by hand. The link lives only in the dialog: it leaves memory when the dialog closes, and is never put in the query cache or in storage.
- Actions on a user, on the users page: each row has a menu, named after the username, that offers to promote or demote the user, to disable or enable the account, to create a password reset link and to delete the account. An account being deleted offers only the deletion, which queues its job again once it failed for good. Each action opens a dialog, and closing it gives the focus back to the button of the menu.
  - A role or status change asks for a confirmation, which says that the sessions of the user are revoked, and for a disabled user that their API tokens stop working. The row then shows the user as the API answers. A change of the admin's own role or status revoked their sessions, so the app goes to the login page.
  - The reset link dialog says that the link replaces the earlier reset links of the user before creating it, then shows the link once, with a copy button, and says that it works once and expires after 24 hours. It handles the link as the invite dialog does: a path gets the origin of the page, and the link leaves memory when the dialog closes.
  - The deletion dialog says that all the data of the user will be removed and asks to type the username, and its button stays disabled until the text matches exactly, case included. On `202`, the row shows the user being deleted. An admin who deletes their own account leaves as from the account page: the app clears the data it cached and goes to the login page, which says that the account is being deleted.
  - `last_admin`, `user_deleting`, `confirmation_mismatch`, `not_found` and the other errors are translated from their code, and the dialog stays open with the message.
- Pending invitations are neither listed nor revoked: the link is shown once, when the invitation is created (FR-4), and expires after 72 hours.
- Deleting data is always behind a confirmation dialog describing exactly what will be removed.

## Data and API notes

- `users` (username unique, email optional and unique when present, role, status `active`, `disabled` or `deleting`). `password_hash` is empty for the external logins of M5.
- Usernames have 1 to 64 characters, without `@`, whitespace, control characters or invisible format characters such as a zero-width space, or the code is `username_invalid`. Emails contain `@`. A login is therefore never ambiguous between a username and an email. Lengths count characters, not bytes.
- Usernames and emails keep the case they were created with, and are unique and looked up ignoring case, in every alphabet, through the columns `username_fold` and `email_fold` ([ADR 0013](../decisions/0013-case-folded-logins.md)).
- `invitations` (kind `invite` or `reset`, token hash, username, email, role, user, expiry, used at, created by). The token is 256 random bits, and only its SHA-256 hash is stored.
- Invitation endpoints:
  - `POST /api/v1/admin/invitations`, for admins only (403 `forbidden` for a member), takes `{"username": "...", "email": "...", "role": "admin" | "member"}`, the email being optional, and answers 201 with the invitation and its `link`, once: `<VERVE_PUBLIC_URL>/invite#<token>`, or `/invite#<token>` when `VERVE_PUBLIC_URL` is not set, to which the client prepends its origin. A username or email that a user has, ignoring case, answers 409 `username_taken` or `email_taken`. A username that breaks the rules answers 422 `username_invalid`, and an email without `@` answers 422 `email_invalid`. The invite dialog of the users page creates them (UX notes).
  - `POST /api/v1/invitations/inspect`, without authentication, takes `{"token": "..."}` and answers the `username` and `expiresAt` of the invitation.
  - `POST /api/v1/invitations/accept`, without authentication, takes `{"token": "...", "password": "..."}`, creates an active user with the username, email and role of the invitation, marks it used, opens their session and answers 201 with the user, as `GET /api/v1/auth/me` does, and the session cookie. A password that breaks the policy answers 422 with the code of the rule, and the invitation stays valid. A username or email that a user took since the invitation answers 409 `username_taken` or `email_taken`. The invitation is checked again in the transaction that creates the user, so that of two concurrent accepts, only one creates them.
  - Both answer 410 `invitation_invalid` for an invitation used, expired or unknown. An invitation is valid until its expiry, included. A body larger than 8 KiB answers 413.
- The invitation page, `/invite`, reads the token from the fragment as FR-4 describes, inspects the invitation, names the invited username and asks the password twice. A link without a token, or whose invitation is no longer valid, shows a message that says so and links to the login page. Once the invitation is accepted, the app opens with the session of the new account.
- Password reset endpoints:
  - `POST /api/v1/admin/users/{id}/password-reset`, for admins only (403 `forbidden` for a member), takes no body and answers 201 with the `userId`, the `expiresAt` and the `link` of a reset link valid 24 hours, once: `<VERVE_PUBLIC_URL>/reset-password#<token>`, or `/reset-password#<token>` when `VERVE_PUBLIC_URL` is not set. The reset link is a row of `invitations` with kind `reset` and the user. Creating one deletes the unused reset links of the user, so that only the latest works. An unknown user answers 404 `not_found`, and an account being deleted 409 `user_deleting`. The actions of the users page create them (UX notes).
  - `POST /api/v1/password-reset`, without authentication, takes `{"token": "...", "password": "..."}`, replaces the password, marks the link used and revokes every session of the user, and answers 204. It opens no session: the user logs in with the new password. A password that breaks the policy answers 422 with the code of the rule, and the link stays valid. A link used, expired, unknown, replaced by a newer one or of an account being deleted answers 410 `reset_link_invalid`. A link is valid until its expiry, included. The link is checked again in the transaction that replaces the password, so that of two concurrent resets, only one succeeds. A body larger than 8 KiB answers 413.
- The password reset page, `/reset-password`, reads the token from the fragment as FR-6 describes and asks the new password twice. A link without a token, or whose reset answers `reset_link_invalid`, shows a message that says so and links to the login page. Once the password is replaced, the page goes to the login page, which says that the password changed.
- Admin endpoints are under `/api/v1/admin/...` and require the admin role.
- Account management endpoints, for admins only (403 `forbidden` for a member):
  - `GET /api/v1/admin/users` lists the users newest first by creation, paginated as described in [Architecture](../architecture.md#pagination). Each user has `id`, `username`, `email` (left out when there is none), `role`, `status`, `createdAt`, `lastLoginAt` (left out when they never logged in) and `activeTokens`, the number of their API tokens that are neither revoked nor expired, never the tokens (FR-8 of [API tokens](api-tokens.md)), `samples`, their number of samples, `storageBytes`, the estimate of their storage in bytes of FR-9, and `lastIngestions`, the end of their last completed import for each origin, such as `{"native": "2026-11-13T08:00:00Z"}`, the origins without one left out, and nothing about their health (FR-9, FR-10). The store reads these for the users of a page at once, from `sample_stats`, the sizes of the routes and the imports, never from a sample. The average sample of the estimate, 178 bytes, is measured once on the synthetic export, and the measure is written next to its constant in the store.
  - `PUT /api/v1/admin/users/{id}/status` takes `{"status": "active" | "disabled"}`, and `PUT /api/v1/admin/users/{id}/role` takes `{"role": "admin" | "member"}`. Both answer 200 with the user, as the list shows them. Disabling revokes every session of the user at once, and their logins fail until they are enabled again (FR-5). A role change revokes every session of the user, so that they log in again with a new session ([Local accounts and sessions](auth-local-accounts-and-sessions.md) FR-9). A status or role that the user already has changes nothing and records nothing.
  - Demoting or disabling the last active admin answers 409 `last_admin` (FR-8). The check runs in the transaction of the write, so that of two concurrent demotions of the last two admins, one fails. A change of an account being deleted answers 409 `user_deleting`, so that it does not cancel the deletion. An unknown user answers 404 `not_found`.
- Account deletion endpoints (FR-11 to FR-13):
  - `DELETE /api/v1/account` takes `{"password": "..."}`, the password of the user of the session, and answers 202 with the session cookie cleared. A wrong password answers 403 `invalid_credentials` and counts as a failed login of the user, which delays their attempts with 429 `rate_limited` as the login does. Re-authentication through OIDC comes with M5.
  - `DELETE /api/v1/admin/users/{id}`, for admins only (403 `forbidden` for a member), takes `{"confirmation": "..."}`, which must be the exact username of the user, case included, or the request answers 422 `confirmation_mismatch`. It answers 202 with the user, as the list shows them, with the status `deleting`. An admin who deletes their own account also gets the session cookie cleared. An unknown user answers 404 `not_found`, and an account whose deletion job is queued or running 409 `user_deleting`. Once that job has failed for good, after its last attempt, the account stays `deleting` and a new request by an admin queues the job again, recorded as a new request.
  - Both answer 409 `last_admin` for the last active admin (FR-8), checked in the transaction of the request. In that transaction, the account takes the status `deleting`, every session of the user is revoked, their queued jobs are cancelled and the cancellation of their running jobs is requested, and the job `account.delete` is queued. A user being deleted cannot log in, and their username and email stay taken until the job has finished.
  - The job `account.delete` carries the user in its payload, `{"userId": 7}`, and has no user of its own, so that it does not remove itself. Its serial key, `account.delete:<user id>`, keeps an account to one deletion job at a time. It cancels the jobs of the user again and, while one of them still runs, fails with an error and retries later, up to 10 attempts, without removing anything. It then removes the samples of the user and their data availability (`sample_stats`), in batches of at most 1,000 rows per transaction, then the routes of their workouts, the largest rows, in batches of at most 100 per transaction, then their workouts, in batches of at most 1,000, then their imports, in batches of at most 1,000, then the user in one transaction, whose foreign keys remove their sessions, preferences, profile, links, sources, block rules, Health Auto Export automations and incomplete uploads ([XML import](ingestion-xml-import.md)), whose files the next `cleanup.uploads` removes, and records the completion, and last removes the jobs of the user, which have no foreign key, in batches of at most 1,000 per transaction. The other large tables of later milestones are removed in batches before the user, as the samples are. The job is safe to run twice: a run that finds the user gone only removes their remaining jobs. A user who is not being deleted fails the job at once.
  - A test lists every table of the schema with a `user_id` column, seeds a row of two users in each, deletes one of them and fails when a table keeps a row of the deleted user or has no seed, so that a new table cannot be forgotten.
- The command line manages the users with the same rules, also while `serve` runs, in shared mode: `verve user list` prints the users with the metadata of the list, `verve user disable <username>` and `verve user enable <username>` change their status, and `verve user reset-password [--password-stdin] <username>` reads the new password as `user create` does (FR-2), applies the password policy and revokes the sessions of the user.
- Setup endpoints, without authentication:
  - `GET /api/v1/setup` answers `{"required": true}` while no user exists, and `{"required": false}` once one does. The count is read at each request, so a user created by the CLI while the server runs is seen at once.
  - `POST /api/v1/setup` takes `{"token": "...", "username": "...", "password": "..."}`, creates an active admin, opens their session and answers 201 with the user, as `GET /api/v1/auth/me` does, and the session cookie. Once a user exists, it answers 409 `setup_completed` whatever the token. Otherwise a wrong token answers 403 `setup_token_invalid`, and a username or password that breaks the rules answers 422 `username_invalid`, `password_too_short`, `password_too_long` or `password_too_common`. A body larger than 8 KiB answers 413. The count and the token are checked before the transaction, so a rejected request never takes the writer or hashes a password. The count is read again in the transaction that creates the admin, so that of two concurrent setups, or of a setup and `verve user create`, only one creates a user. It is also read again after a wrong token: a setup overtaken by another one, which created the admin and revoked the token, answers 409 too.
- Each creation records the audit event `user.created`, each invitation `user.invited`, and each change of status, role or password `user.disabled`, `user.enabled`, `user.role_changed` or `user.password_reset`, each reset link `user.password_reset_link_created`, each reset through a link `auth.password_reset_completed`, and each account deletion `user.deletion_requested` and `user.deletion_completed` (see [Audit log](audit-log.md)).
- Instance settings endpoints (M2), for admins only (403 `forbidden` for a member, 401 `unauthorized` without a session):
  - `GET /api/v1/admin/settings` answers the groups of the page (FR-14) and their settings, in the order of the page, each with its key, its value and its origin, `default`, `admin` or `environment`, and for `environment` the name of its variable, also when the YAML file sets the value: `{"groups": [{"key": "general", "settings": [{"key": "public_url", "value": null, "origin": "default"}, {"key": "default_language", "value": "fr", "origin": "admin"}]}]}`.
  - `PATCH /api/v1/admin/settings` takes a flat object of the settings to change, such as `{"default_language": "fr"}`, keeps the ones left out, and answers as `GET` does. `null` removes the admin value of a setting, which goes back to its default. A setting that the environment sets answers 409 `setting_locked`, and an invalid value 422 with the code of the setting, such as `language_unsupported`, the first in the order of the page when several are refused. A key that no setting has, or a value that is neither a string nor `null`, answers 422. One request changes its settings together, or none of them. A registry in `internal/settings` lists each setting with its group, its default, its validation and the path of the configuration that can set it, so that a later group adds entries to it.
  - The general group holds `public_url` and `default_language`. `public_url` has the value of `VERVE_PUBLIC_URL`, or of `public_url` in the YAML file, with the origin `environment` and the variable `VERVE_PUBLIC_URL`, or `null` with the origin `default` when both are missing, and `PATCH` always answers 409 `setting_locked` for it, since only the environment sets it. `default_language` is as FR-14 says, and a language that Verve does not support answers 422 `language_unsupported`, as the language preference does.
- `GET /api/v1/meta`, without authentication, answers `defaultLanguage` (M2), the default language of the instance, so that the pages without a session use it ([Internationalization](platform-i18n.md) FR-5).

## Edge cases

- Setup token lost, for example after log rotation: restarting Verve prints a new one and invalidates the old one.
- Invitation link used twice: second use fails with a clear message.
- Username collision with an OIDC or proxy header identity: handled by the linking rules in those features.
- Deleting a user while an import is running: the import is cancelled first.
- A disabled user with an active Health Auto Export automation: requests return 401 and the import history of that user records nothing.

## Acceptance criteria

- [ ] The setup page cannot be used without the token printed at startup.
- [ ] The setup token appears only in the dedicated startup line, never in a log attribute.
- [ ] Once a user exists, the setup token is rejected and `serve` prints no setup line.
- [ ] An admin cannot reach any endpoint returning another user's health data.
- [ ] Disabling a user immediately invalidates their sessions and tokens.
- [ ] Deleting an account removes all its rows from every user-owned table.

## Future ideas

- Sharing between accounts with fine-grained scopes (per metric group, read-only).
- Storage quotas per user.
