# Architecture

This document describes how Verve is put together. Feature-level behavior lives in [features/](features/), and the reasoning behind the main choices lives in [decisions/](decisions/).

## Goals and constraints

- **Single binary**: one executable contains the API, the web app, the job worker and the CLI. The only state is the data directory.
- **Self-hosted first**: no external service is required to run Verve. Optional integrations (OIDC, SMTP, ntfy, map tiles) are opt-in or replaceable.
- **Privacy**: no telemetry, no update checks by default, health values never appear in logs, metrics or notifications unless the user opts in.
- **Small hardware**: must run comfortably on a Raspberry Pi 4. Targets: idle memory under 100 MB, streaming XML import under 300 MB peak memory.
- **Household scale**: a handful of users, tens of millions of samples per user over many years.

## Component overview

```
                         +--------------------------------------------------------------+
                         |                         verve binary                         |
                         |                                                              |
 Browser / PWA  <------->|  HTTP server (net/http)                                      |
                         |   |- static SPA (embed.FS, index.html fallback)              |
                         |   |- REST API /api/v1 (Huma, OpenAPI 3.1)                    |
                         |   |- auth middleware (session cookie, Bearer token,          |
                         |   |                   trusted proxy header)                  |
                         |   |- /healthz /readyz /metrics                               |
                         |                                                              |
 Health Auto Export ---->|  Ingestion                                                   |
 XML upload (tus) ------>|   |- adapters: xmlexport, healthautoexport, native           |
 CLI import ------------>|   |- pipeline: normalize, resolve source, block rules,       |
                         |   |            dedupe, batch upsert, mark dirty ranges       |
                         |                                                              |
                         |  Job worker (persistent jobs table)                          |
                         |   |- imports, aggregate recompute, records, energy           |
                         |   |- weekly check-ins, notifications, backups, exports       |
                         |                                                              |
                         |  Domain services                                             |
                         |   |- catalog (metric types, units)   |- sleep               |
                         |   |- aggregates                      |- workouts            |
                         |   |- energy                          |- plans               |
                         |   |- notify                          |- audit               |
                         |                                                              |
                         |  Storage interfaces  -->  SQLite implementation (sqlc)       |
                         +-------------------------------|------------------------------+
                                                         v
                                              /data/verve.db (WAL)
```

## Repository layout (proposed)

```
cmd/verve/                 entry point and CLI commands (cobra)
internal/
  app/                     dependency wiring, lifecycle
  config/                  env and YAML loading, validation
  logging/                 slog setup, redaction, request logger in context
  httpapi/                 Huma operations, middleware, SPA handler
  auth/                    passwords, sessions, tokens, totp, oidc, proxy header
  preferences/             user preferences and profile: validation of a change, timezone and its UTC fallback, week start, profile with the height of Apple Health and its prefill from the `Me` element, effective heart rate values and zones
  ingest/                  pipeline
    xmlexport/             Apple Health export.zip adapter
    healthautoexport/      Health Auto Export JSON adapter
    native/                Verve native ingest format
  catalog/                 metric type and activity type catalogs, unit conversion
  aggregate/               hourly and daily aggregates, source selection
  settings/                instance settings that admins manage: registry of the settings by group, resolution from the default, the admin value and the environment, locks and changes
  deletion/                deletion of data: records in the request, the records of a scope as the job data.delete, and the changes of block rules
  sleep/                   night assembly, stages, statistics
  workouts/                time in zone, splits, best efforts, duplicates
  energy/                  expenditure estimation
  plans/                   plans, targets, check-ins
  notify/                  channels and events
  jobs/                    persistent job queue and worker
  backup/                  scheduled backups, restore
  audit/                   audit events
  store/                   storage interfaces (repositories)
  store/storetest/         contract test suites run against every storage implementation
  store/sqlite/            SQLite implementation, sqlc queries, goose migrations
  store/sqlite/sqlitetest/ migrated databases for tests, copied from a template migrated once per test binary
  store/sqlite/sqlcgen/    Go code generated by sqlc from the queries (never edited by hand)
  synthexport/             invented Apple Health exports for the tests of the import
  webui/                   embedded SPA: dist/ receives the Vite build from task build
tools/                     build and test helpers run with go run (importcheck, syncdist, synthexport)
web/                       React SPA (Vite)
  src/routes/              TanStack Router file-based routes
  src/api/                 generated OpenAPI client and TanStack Query hooks
  src/components/charts/   chart wrapper components (the only place importing TanStack Charts)
  src/components/priorities/ source priority editor (its sortable-list.tsx is the only place importing dnd-kit)
  src/locales/             translation files
  e2e/                     Playwright tests against the production binary
docs/                      this documentation
```

## Backend

| Concern | Choice |
|---|---|
| Language | Go 1.27 |
| HTTP | `net/http` with method and path patterns |
| API | Huma v2, code-first, generates OpenAPI 3.1, validates inputs, RFC 9457 errors ([ADR 0004](decisions/0004-huma-code-first-openapi.md)) |
| Database | SQLite in WAL mode via `modernc.org/sqlite` (pure Go, no CGO) ([ADR 0001](decisions/0001-sqlite-behind-storage-interface.md)) |
| Queries | sqlc generated code behind repository interfaces |
| Migrations | goose, SQL files embedded in the binary, applied at startup after an automatic backup |
| Background work | in-process worker backed by a `jobs` table, survives restarts, no external broker |
| Auth | argon2id, server-side sessions, `coreos/go-oidc`, `pquerna/otp` ([ADR 0005](decisions/0005-server-side-sessions.md)) |
| Logging | `log/slog`, JSON or text |
| CLI | cobra, subcommands of the same binary |
| Release | release-please, goreleaser, GitHub Actions, Taskfile for local development |

### Storage interfaces

Domain code depends on repository interfaces declared in `internal/store`, never on SQLite directly. The SQLite implementation lives in `internal/store/sqlite`. A Postgres implementation is not planned but must remain possible without touching domain code. Rules:

- No SQLite-specific types or functions leak out of `internal/store/sqlite`. A depguard rule in `.golangci.yml` fails lint when `modernc.org/sqlite` or `internal/store/sqlite` is imported outside `internal/store/sqlite` and `internal/app`, which wires the implementation. Test files may import `internal/store/sqlite`, because database tests use a real file.
- `store.Store` gives access to the repositories and is the unit of work: `WithTx(ctx, fn)` runs `fn` with repositories bound to one transaction, never a `*sql.Tx`. The transaction commits when `fn` returns nil, and rolls back when `fn` returns an error (returned unchanged) or panics (the panic propagates). `fn` must only use the repositories it receives: a write through the store inside `fn` would wait for the writer that `fn` holds.
- Outside `WithTx`, the SQLite repositories read on the reader pool and run each write in its own transaction on the writer.
- `Snapshot(ctx, path)` writes a consistent copy of the whole storage to a new file, without holding the writer, for the [backups](features/backups.md). The SQLite implementation runs `VACUUM INTO` on a connection of its own.
- `AfterCommit(fn)` on the repositories calls `fn` once their writes are committed: at once outside `WithTx`, after the commit inside it, and never after a rollback. It is how work that follows a write, such as waking up the job worker, stays out of the transaction.
- Missing records are reported with `store.ErrNotFound`, conflicting writes with `store.ErrConflict` and values that the store refuses with `store.ErrInvalid`, and writes that fail because the database or the disk is full with `store.ErrFull`, checked with `errors.Is`.
- Queries are written in SQL in `internal/store/sqlite/queries` and compiled by sqlc into `internal/store/sqlite/sqlcgen` with `task generate`. CI fails when the generated code is out of date.
- The contract suites in `internal/store/storetest` (for example `RunInstanceSettings(t, newStore)`) specify the behavior of each repository. Every implementation runs them against a real, migrated database, so that a second implementation can be validated against the same tests.
- Time values cross the interface as `time.Time` in UTC. Each implementation chooses its own on-disk representation.
- Aggregation logic that needs heavy SQL stays inside the implementation behind intent-revealing methods (for example `RecomputeHourly(ctx, userID, typeID, from, to)`).

### Job worker

See [Job worker](features/platform-jobs.md). A single worker pool polls the `jobs` table. Jobs have a kind, a JSON payload, a status, an attempt counter, a `run_at` time and a lease (`locked_until`). Failed jobs are retried with exponential backoff, then marked failed and surfaced to admins. Kinds include `import.xml`, `import.hae`, `import.native`, `aggregate.recompute`, `sources.merge`, `data.delete`, `workouts.records`, `energy.daily`, `plan.checkin`, `notify.deliver`, `backup.run`, `backup.create`, `export.build`, `cleanup.uploads`, `cleanup.inbox`, `cleanup.sessions`, `jobs.purge`, `audit.purge`. Every import kind has the serial key `import:<user id>`, so that one import runs at a time per user whatever its origin ([Ingestion pipeline](features/ingestion-pipeline.md) FR-4). `sources.merge` and `data.delete` share that key, so that no import runs during a merge or a deletion, while `aggregate.recompute` has its own key `aggregate:<user id>` ([Storage and aggregates](features/data-storage-and-aggregates.md) FR-9).

SQLite allows one writer at a time. The database runs in WAL mode with two connection pools: a single writer connection whose transactions start with `BEGIN IMMEDIATE`, so concurrent writers queue instead of failing with `SQLITE_BUSY`, and a read-only pool that long writes (imports) never block. Writers use short transactions (bounded batches) so that API requests are never blocked for long. A `busy_timeout` is set on every connection. On shutdown the database is closed after the HTTP server has stopped, and the WAL is checkpointed with `TRUNCATE` without waiting: when another process blocks the checkpoint, the WAL stays in place and the last connection to close finishes it. CLI commands that run next to the server skip that checkpoint, which would hold off its writers.

## Frontend

| Concern | Choice |
|---|---|
| Framework | React 19 SPA built with Vite 8 |
| Routing | TanStack Router 1.x, file-based routes through the Vite plugin, typed search params ([ADR 0002](decisions/0002-tanstack-router-without-start.md)) |
| Server state | TanStack Query 5 |
| Tables | TanStack Table 9 |
| Forms | TanStack Form 1 |
| Charts | TanStack Charts 1.x behind wrapper components ([ADR 0003](decisions/0003-tanstack-charts-behind-wrappers.md)), whose contract is [ADR 0016](decisions/0016-chart-wrapper-contract.md) |
| Drag and drop | dnd-kit (`@dnd-kit/core` 6, `@dnd-kit/sortable` 10) behind one sortable list component, with its keyboard sensor and translated announcements |
| API client | generated from the OpenAPI spec with Hey API (`@hey-api/openapi-ts`) and its TanStack Query plugin |
| UI | Tailwind CSS 4 and shadcn/ui |
| Dashboard grid | react-grid-layout |
| Internationalization | i18next with react-i18next, i18next-cli ([ADR 0009](decisions/0009-i18next.md)) |
| Tests | Vitest, Testing Library, MSW, Playwright |
| Maps | MapLibre GL, optional PMTiles |

Routing state that users may want to bookmark or share (metric, period, granularity, filters) lives in typed search params, not in component state.

The OpenAPI spec is produced by the binary itself (`verve openapi > web/openapi.json`) and the client is regenerated as part of the build. A change to a Go API type that breaks the frontend fails the frontend type check.

The generated client lives in `web/src/api/generated`, with one TanStack Query options function per operation (for example `getMetaOptions()` for `get-meta`). `web/src/api/client.ts` configures it: requests go to the origin of the app with `credentials: 'same-origin'`, every request other than GET carries the header `Verve-Csrf: 1`, and an error response that is not `application/problem+json`, such as the error page of a reverse proxy, is replaced by a problem with its status and the code `unexpected_response`. The generated client throws the body of an error response, so every error it throws for a response is a problem, and the status of a proxy error is not lost.

Uploads of [XML import](features/ingestion-xml-import.md) go through `tus-js-client`, the one exception to the generated API client, since tus is not part of the OpenAPI operations. Its requests carry the same `Verve-Csrf: 1` header.

The root route renders the app shell. `ConnectionGate` (`web/src/components/status/`) queries `/api/v1/meta` with `metaQueryOptions()` from `web/src/api/meta.ts`, refetched on window focus and every 5 minutes, never retried by TanStack Query, and run even when the browser reports no network (`networkMode: "always"`), so that an offline device gets the unreachable screen instead of a paused query. `classifyApiError()` from `web/src/api/errors.ts` tells a server that cannot be reached (a network error, 502 or 504 from a reverse proxy, or a 503 that is not a Verve problem, as a proxy answers when its backend is down) from a server that is starting (503 with the code `starting`) and from any other error. In the first two cases the gate replaces the layout with a full-page screen and refetches every 5 seconds until the server answers. Other errors let the layout through. `useVersionWatch()` from `web/src/lib/version-watch.ts` remembers the version of the first answer, and once the server reports another one, turns the next client-side navigation into a full page load of its target, so that the frontend of the new version loads.

`createAppRouter()` from `web/src/router.tsx` creates the router and its QueryClient, available both in the route context (for `beforeLoad` and loaders) and through `QueryClientProvider` (for hooks). The route context also holds `readFragmentSecret()` from `web/src/lib/fragment-secret.ts`, with which the pages opened by a link that carries a secret, such as `/setup`, read it in their `beforeLoad` and remove the fragment from the history before any request ([ADR 0010](decisions/0010-secrets-in-url-fragments.md)). The routes that need a session are the children of the pathless route `web/src/routes/_authenticated.tsx`. Its `beforeLoad` reads the user of the session with `GET /api/v1/auth/me`, from the query cache when it holds them, and puts them in the route context. Without a session, it redirects to `/setup` while setup is required, and to `/login?redirect=<URL>` otherwise. Public pages (login, setup, invitation and password reset) and the not-found page stay outside it, so that they never check the session. `ConnectionGate` stays at the root: an unreachable server must not look like a logged out user. Once a page is shown, any query that answers 401 means that the session ended: queries do not retry a 401, and the `QueryCache` `onError` of the client calls `leaveSession()` from `web/src/lib/session.ts`, as logout does, which goes to the login page, here with the current URL as the target, and clears the query cache. The deletion of the account leaves the session the same way, with the flag `accountDeleted` for the login page. A login, or the setup that creates the first admin, clears it too before it stores the new user, with `enterSession()` from the same file, since the guard leaves the cache as it is when it finds no session. With the user of the `_authenticated` match, the root reads their preferences, and applies their language with `useAppLanguage()` from `web/src/i18n/use-app-language.ts` and their theme with `useTheme()` from `web/src/theme/theme.ts`, which keeps it in `localStorage["verve.theme"]` for `web/public/theme.js` to show at the next load, and which `leaveSession()` forgets. Without one, as on the login page once the user signed out, it applies the browser language or the default language of the instance, and the system theme ([Internationalization](features/platform-i18n.md) FR-5, [User preferences and profile](features/user-preferences-and-profile.md) FR-6). The root passes the user of the `_authenticated` match to `AppLayout`, which shows the navigation only with a user: a tab bar on a phone and a sidebar on a wide screen, both fed by the entry list of `web/src/components/layout/navigation.ts` ([PWA and mobile](features/pwa-and-mobile.md) FR-2). The component of `_authenticated` renders `ImportBanner` (`web/src/components/import-banner.tsx`), which shows while an import of the user runs ([Ingestion pipeline](features/ingestion-pipeline.md#ux-notes)), its page, `TimezoneBanner` (`web/src/components/timezone-banner.tsx`), which offers the zone of the browser once it has differed from the timezone of the user for 24 hours, with the pure state of `web/src/lib/timezone-mismatch.ts` kept in `localStorage["verve.timezoneMismatch"]`, which `leaveSession()` forgets ([User preferences and profile](features/user-preferences-and-profile.md#edge-cases)), and `TimezoneDialog` (`web/src/components/timezone-dialog.tsx`), which asks a user without a timezone to confirm the one of the browser, stores it with the week start of the browser locale when the user has none (`browserWeekStart()` of `web/src/lib/week-start.ts`, [User preferences and profile](features/user-preferences-and-profile.md) FR-4), and once stored writes the preferences that the API answers into the query cache and the timezone into the cached user of the session, as the Time section of the preferences page does when the user changes their timezone. The pages read the timezone from the route context: both then load the current page again with `router.invalidate()`, the dialog through `useUpdateSessionTimezone()` of `web/src/lib/timezone.ts` and the preferences page through `useSavePreferences()` of `web/src/components/preferences/use-save-preferences.ts`, so that its dates show in the new zone at once. `useSavePreferences()` also writes the preferences that the API answers into the query cache, from which the root applies a saved language and theme, and `useUnits()` the saved units, at once, and refreshes the effective heart rate values once heart rate settings are saved, as the Profile section does once the profile is saved. The timezone step of setup stores it without that, since setup goes to the login page once the admin exists. The language step of setup, before it, stores the language and the unit system of the admin with the week start of the browser locale, then the language as the default language of the instance, and writes the preferences into the query cache, from which the root applies the language once the pages of the session open. Until then, the root has no user for that page, so the step switches the language itself, which `useAppLanguage()` keeps, since it applies the language only when the one it resolves changes.

Forms use TanStack Form through `useAppForm()` from `web/src/components/form/app-form.tsx`, whose `field.TextField` renders a labelled input that its first error describes once the field is touched, or that its `error` prop describes, such as the error that the API answered about its value. `Choice` from `web/src/components/form/choice.tsx` renders a radio button or a checkbox with its label and description, as in the token creation and the invite dialogs. Fields that several forms share are field groups built with `withFieldGroup()` from the same file, such as `NewPasswordFields`, the new password and its confirmation of the setup, invitation, password reset and account pages, `CurrentPasswordField`, the password that a user has, of the login page, the password change and the account deletion, and `TimezoneField`, the timezone of the setup, the first-login dialog and the Time section of the preferences page.

Values reach the pages in canonical units. `useUnits()` from `web/src/units/use-units.ts` reads the preferences and the metric types through the generated client and gives the units of the user ([User preferences and profile](features/user-preferences-and-profile.md) FR-2) and, for a metric type or a field of a workout, its conversions to and from the unit shown and the formatters of the converted values and differences, which a page passes to the chart wrappers ([ADR 0016](decisions/0016-chart-wrapper-contract.md)). Its pure functions resolve the units (`resolve.ts`), convert (`convert.ts`), and format with the decimals of each unit and the unit symbols of the `units` keys of `common` (`format.ts`). `previewUnit()` (`preview.ts`) writes a sample value of a dimension in a selection of units that is not saved yet, for the preview of the preferences page. No code outside `web/src/units/` converts units.

## Data flows

### Ingestion

```
source payload
  -> adapter (xmlexport | healthautoexport | native): parse in streaming mode into normalized records
  -> catalog: map type identifiers, convert units to canonical units, parse time with offset
  -> sources: find or create the source for this user
  -> block rules: drop matching records, count them
  -> dedupe: compute the natural key, upsert in batches
  -> dirty ranges: record (type, time range) per user, enqueue aggregate.recompute
  -> import report: received, inserted, updated, duplicates, blocked, invalid, unsupported,
                   suspicious, warnings, deleted, notFound, in total and per type
```

See [Ingestion pipeline](features/ingestion-pipeline.md).

### Reads

Charts read from precomputed aggregates whenever the requested granularity allows it (hour, day, week, month, year). Raw samples are read only for short ranges (a single day, a workout, a night of sleep). The API downsamples long raw series server-side so the frontend never receives more points than it can draw.

## Conceptual data model

Every user-owned row carries a `user_id`. All queries are scoped by user, and the storage layer exposes no method that reads health data across users. `metric_types` is instance-wide: a type created on first sight is shared by every user, and the catalog holds no health data. An uncurated type is listed to a user only once `sample_stats` shows they have samples of it (see [Storage and aggregates](features/data-storage-and-aggregates.md) FR-2).

| Entity | Purpose |
|---|---|
| `users` | Account, role (`admin`, `member`), status |
| `invitations` | Single-use invitation and password reset links (hashed) |
| `user_preferences`, `user_profile` | Units, timezone, language, theme, week start, sleep window, stale threshold, goals, heart rate settings, Today layout; date of birth, sex and height with their origins |
| `sessions` | Server-side sessions (hashed id, public id, method, expiry, last seen, IP, user agent) |
| `api_tokens` | Hashed tokens with scopes and usage metadata |
| `oidc_identities`, `totp_secrets`, `recovery_codes` | Advanced authentication |
| `metric_types` | Instance-wide catalog, without `user_id` and without health data: key, HealthKit identifier, kind (quantity or category), canonical unit, aggregation style (cumulative or discrete), display group, uncurated flag |
| `sources` | Devices and apps that produced data, identified by name and device model, with a display name, the details of the latest record, first and last seen, a detected or user-set kind (watch, phone, scale, ring, app, manual, aggregated, unknown), and the target of a merge in progress |
| `samples` | Generic quantity and category samples: type, source, start, end, original UTC offset, value, optional min and max for pre-aggregated points, category value, origin, import id (referencing no table, so that purging import reports leaves samples alone), natural key, metadata |
| `sample_stats` | Data availability per user and type: first start, last start, count, longest duration, maintained in the transaction of every write that adds, removes or moves samples |
| `workouts` | Activity type (a key from the activity type catalog shipped with the binary), source, origin, external id, time range, original UTC offset, duration, totals (distance, active and total energy, elevation gain and loss, average and max heart rate), indoor flag, location type, events, import id (referencing no table), natural key, metadata, and the kept workout of a duplicate |
| `workout_routes` | One compressed, columnar encoded route per workout ([ADR 0014](decisions/0014-route-encoding.md)), removed with it, plus the user of the workout, bounding box, total distance, point count and simplified polyline |
| `agg_hourly`, `agg_daily` | Precomputed aggregates after source selection: sum, count, min, max, last value and its time, selected source, and for days the hours with data, keyed by the UTC start of a local hour or day |
| `aggregate_dirty_ranges` | Time ranges per user and type whose aggregates wait for recomputation |
| `source_aliases` | Merged sources (old and new device names), matched by the same name and device model as sources, and the identity without model that a source left behind when it took a model, or when a record without model matched it as the only source of its name |
| `source_priorities`, `source_priority_entries` | Per user and metric, as set by the user only: the combine flag, and the position of each ordered or ignored source, removed with its source. Defaults are resolved at read time |
| `source_stats` | Sample count per user and source, maintained with `sample_stats` |
| `block_rules` | Record rules, and source, type or source and type rules with an optional time range on the record start, each with its origin and the count of records they blocked. A record rule keeps the natural key of its record and the fields it is computed from, so that a merge can move it ([Deletion and block rules](features/data-deletion-and-block-rules.md)) |
| `imports` | Import history: origin, token id (referencing no table, so that revoking a token keeps the history), client metadata, the name of its inbox file, status and its times, the position of the next record, the uncompressed size of an XML export for its progress, and the report (counters in total, per type key and for the workouts, period, routes, sample error messages) |
| `hae_automations` | Freshness of each Health Auto Export automation per user, by automation id: name, last request, last completed import, last import with data ([Health Auto Export endpoint](features/ingestion-health-auto-export.md) FR-13) |
| `uploads` | Incomplete resumable uploads of [XML import](features/ingestion-xml-import.md): id, user, file name, length, offset, created at, expires at. Their files are in `/data/uploads` under a random name, and a completed upload becomes an inbox file ([ADR 0015](decisions/0015-handwritten-tus-server.md)) |
| `jobs` | Persistent background jobs |
| `sleep_nights` | Assembled nights with stage statistics |
| `personal_records` | Best efforts and records per sport, with history |
| `energy_estimates` | Daily maintenance estimates with method and confidence |
| `plans`, `plan_checkins` | Goals, targets and weekly check-ins |
| `dashboards` | Custom dashboard definitions and layouts |
| `exports` | Generated user exports and their expiry |
| `notification_channels`, `notification_subscriptions`, `notification_deliveries` | Notifications |
| `audit_events` | Audit log |
| `instance_settings` | Admin-managed settings stored in the database |

## Cross-cutting rules

### Time

- Samples are stored in UTC with their original UTC offset, so a sample can be shown in the local time where it was recorded.
- SQLite stores timestamps as `INTEGER` Unix milliseconds in UTC.
- "Today", daily aggregates and weekly boundaries are computed in the user's timezone preference. Changing the timezone triggers a recompute of hourly and daily aggregates ([ADR 0012](decisions/0012-local-hour-aggregates.md)).
- Sleep is attributed to nights using a configurable window (default 18:00 to 18:00, attributed to the wake-up date).

### Units

Values are stored in canonical units and converted only for display. The table covers every dimension of the HealthKit quantity types, and lists for each the unit strings that the pipeline accepts, in the syntax of HealthKit unit strings (`HKUnit`). A category type has the unit count, since its samples are counted. The metric type catalog (`internal/catalog/catalog.yaml`) writes each canonical unit as in the last column, without the range.

- Unit strings are matched exactly, as HealthKit writes them, from a table in code in `internal/catalog`. HealthKit writes micro as `mc` (`mcg`), and a compound unit with a middle dot (`mL/min·kg`).
- A value of a curated type with a unit that the table does not list, or lists for another dimension than the canonical unit of the type, is invalid ([Ingestion pipeline](features/ingestion-pipeline.md) FR-2).
- Duration and short duration are one dimension, time, with two canonical units.
- HealthKit writes percentages as fractions: a value of `0.97` with the unit `%` is 97 %, and is stored as `0.97`.
- An uncurated type stores the unit of its first record as its unit, without conversion. A later record with the same unit is stored as received. A record with another unit converts to the unit of the type when both units are in the table and share a dimension, and is invalid otherwise.

| Dimension | Examples | Accepted unit strings | Canonical unit |
|---|---|---|---|
| Count | steps, flights climbed, falls, swimming strokes, inhaler usage, body mass index, UV index | `count` | count |
| Mass | body mass, lean body mass, nutrients | `kg`, `g`, `mg`, `mcg`, `lb`, `oz`, `st` | kg |
| Length, distance | distances, height, waist circumference, stride and step length, vertical oscillation, underwater depth | `m`, `km`, `cm`, `mm`, `in`, `ft`, `yd`, `mi` | m |
| Volume | water, forced vital capacity | `L`, `mL`, `fl_oz_us`, `fl_oz_imp`, `cup_us`, `cup_imp`, `pt_us`, `pt_imp` | L |
| Energy | active, basal and dietary energy | `kcal`, `Cal`, `cal`, `kJ`, `J` | kcal |
| Duration | exercise, move, stand time, time in daylight | `s`, `ms`, `min`, `hr`, `d` | s |
| Short duration | heart rate variability, running ground contact time | `s`, `ms`, `min`, `hr`, `d` | ms |
| Rate | heart rate, respiratory rate, cycling cadence | `count/min`, `count/s` | count/min |
| Speed | running, walking, cycling, stair speeds | `m/s`, `km/hr`, `mi/hr` | m/s |
| Power | running and cycling power | `W`, `kW` | W |
| Temperature | body, basal body, wrist and water temperature | `degC`, `degF`, `K` | degC |
| Percentages | oxygen saturation, body fat, walking asymmetry, blood alcohol content | `%` | fraction (0 to 1) |
| Blood glucose | blood glucose | `mg/dL`, `mmol<180.15588000005408>/L` | mg/dL |
| Blood pressure | systolic and diastolic | `mmHg`, `kPa` | mmHg |
| VO2max | VO2max | `mL/min·kg` | mL/(kg.min) |
| Physical effort | physical effort (METs) | `kcal/hr·kg` | kcal/(kg.h) |
| Effort score | workout effort score | `appleEffortScore` | appleEffortScore (1 to 10) |
| Sound level | environmental and headphone audio exposure, sound reduction | `dBASPL` | dBASPL |
| Air flow | peak expiratory flow rate | `L/min` | L/min |
| Electrical conductance | electrodermal activity | `S`, `mS`, `mcS` | S |
| Insulin | insulin delivery | `IU` | IU |

### Security baseline

- Strict security headers on every response, set by `internal/httpapi/security.go` after request logging and before the router:
  - `Content-Security-Policy`: same-origin resources only (`default-src`, `script-src`, `font-src`, `connect-src`, `manifest-src`, `base-uri`, `form-action` are `'self'`), `style-src 'self' 'unsafe-inline'` because UI libraries set inline styles for positioning, `img-src 'self' data: blob:`, `worker-src 'self' blob:`, `object-src 'none'` and `frame-ancestors 'none'`. Scripts never need inline code. The policy is built with `CSP.With`, which the maps feature uses to add the tile host only when configured. A handler that sets its own policy with `Header().Set` keeps it.
  - `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`.
  - `Strict-Transport-Security: max-age=31536000` only when `VERVE_PUBLIC_URL` is HTTPS.
- Session cookies are `HttpOnly`, `Secure` when `VERVE_PUBLIC_URL` is HTTPS, `SameSite=Lax`, and use the `__Host-` prefix when possible.
- State-changing requests require a custom header and a matching `Origin` (CSRF protection).
- Secrets at rest (TOTP secrets, OIDC client secret, SMTP password, webhook secrets) are encrypted with a key from `VERVE_SECRET_KEY`, or generated once in the data directory.
- `X-Forwarded-*` headers are trusted only from `VERVE_TRUSTED_PROXIES`.
- Logs never contain health values, tokens, passwords or session ids. The only exception is the first-run setup token, printed at startup outside the `slog` handler while no user exists (see [Accounts and administration](features/accounts-and-administration.md) FR-1).
- Secrets (single-use link tokens, API tokens, session ids, passwords) never appear in the path or query string of a URL that Verve serves or generates: the path is written to Verve's request log, and the path and query string reach reverse proxy access logs and the `Referer` header. A link that carries a secret, such as a setup, invitation or password reset link, puts it in the URL fragment (`#...`), which browsers never send to a server. The SPA removes the fragment from the address bar with `history.replaceState` right after reading it, before sending any request, keeps the secret in memory only and sends it to the API in a request body. The OIDC callback is the only exception: it receives `code` and `state` in the query string, the default response mode of the Authorization Code flow, and the code is single-use and bound to PKCE. The reasons are in [ADR 0010](decisions/0010-secrets-in-url-fragments.md).

### Errors

API errors use RFC 9457 problem details with a stable machine-readable `code`. The frontend translates codes into localized messages. One code comes from the API client rather than the server: `unexpected_response`, for an error response that is not a problem, such as the error page of a reverse proxy (see [Frontend](#frontend)).

The errors raised by Huma, such as validation errors, have the same shape: `huma.NewError` is replaced once, when the API is built, by a constructor of `Problem`. Their `code` defaults from the status: 400 `bad_request`, 401 `unauthorized`, 403 `forbidden`, 404 `not_found`, 409 `conflict`, 422 `validation_failed`, 429 `rate_limited`, 503 `unavailable`, any other client error `bad_request` and any other server error `internal`. Validation errors list one entry per invalid field in `errors`, with `message`, `location` (for example `body.name` or `query.limit`) and `value`. Server errors never have `errors`: an operation that fails with an error that is not a problem answers 500 `internal` with the detail `unexpected error occurred`, because the message of an internal error may hold file paths or queries.

### Pagination

List endpoints share one shape, defined in `internal/httpapi/pagination.go`. They take the query parameters `cursor` and `limit` (`PageParams`, embedded in the input of the operation) and answer `{"items": [...], "nextCursor": "..."}` (`Page[T]`), newest first. `limit` defaults to 50, and a larger limit than 200 counts as 200. `nextCursor` is left out on the last page, and `items` is an empty array, never null, when nothing matches. A list that stays short by nature, such as the backup archives of [Backups](features/backups.md) or the metric types of [Storage and aggregates](features/data-storage-and-aggregates.md), answers `{"items": [...]}` without paging, with the fields of its own next to `items`. The raw samples of [Storage and aggregates](features/data-storage-and-aggregates.md) FR-12 take the same `cursor`, but list oldest first, with a `limit` of 500 by default that answers 422 above 5,000, as charts read them in order and in larger pages.

The cursor is opaque to clients: it encodes the time and the id of the last item of the page. The store lists the items after that position (`store.PageRequest` and `store.Cursor`), sorted by time then id, with the time column indexed (keyset pagination). Following the cursors therefore returns each item once, even while new items arrive: they are newer than the first page. `listPage` asks the store for one item more than the limit to know whether a next page exists. A cursor that the API did not produce answers 422 `validation_failed`, with `query.cursor` as the invalid field, next to the other invalid fields: `PageParams` decodes it in its Huma resolver, which an input with its own resolver calls.

## Testing strategy (proposed)

- Unit tests for pure computations: unit conversion, source selection, sleep assembly, zones, splits, best efforts, energy estimation, plan targets.
- Integration tests against a real SQLite database for repositories and the ingestion pipeline. A test opens it with `sqlitetest.Open`, which copies a database migrated once per test binary: applying every migration in every test made the migrations most of the time of the database tests under the race detector. Only the tests of the migrations start from an empty database.
- Fixtures checked into the repository: a synthetic Apple Health export, unpacked in the `testdata/` of `internal/synthexport`, and synthetic Health Auto Export payloads in the `testdata/` of `internal/ingest/healthautoexport`, written from the help center of the app and the sources listed in [Health Auto Export endpoint](features/ingestion-health-auto-export.md#sources-of-the-format), never from a captured request. `tools/synthexport` writes a synthetic export of any size.
- Memory and time of a large import: the `import-check` CI job runs `tools/importcheck` on the built binary. The tool generates a synthetic export of at least 1 GB of uncompressed XML with `internal/synthexport`, at the density of a real Apple Watch, creates a user in a new data directory, imports the export with `verve import xml`, and fails when the peak resident memory of that process, read from `getrusage` of the child, exceeds 300 MB (MB meaning 10^6 bytes). It measures the resident memory of the real binary, which the 300 MB target is about, rather than the Go heap, which leaves out SQLite and the buffers of the zip reader. Its duration is printed, and fails the job only above 30 minutes, when the tool stops the import, so that the time of a shared runner cannot make it flaky. The job writes the size of the export, the duration and the peak memory to its run summary.
- API contract: the generated OpenAPI spec is committed and diffed in CI.
- Smoke tests with Playwright against the production binary, in Chromium and WebKit, on every pull request.
- End-to-end tests for critical flows: setup from M1, import and the Today page once M2 is reached.
