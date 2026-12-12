# Health Auto Export endpoint

- **Status:** Planned
- **Milestone:** M1
- **Related:** [Ingestion pipeline](ingestion-pipeline.md), [API tokens](api-tokens.md), [Deduplication and source priority](data-deduplication-and-source-priority.md), [Storage and aggregates](data-storage-and-aggregates.md), [Notifications](notifications.md)

## Summary

Continuous sync through the [Health Auto Export](https://apps.apple.com/app/id1115567069) iOS app, whose REST API automations POST JSON to a URL on a schedule. Verve exposes a dedicated endpoint that accepts the app's JSON export format version 2 and converts it into normalized records for the shared pipeline.

The format comes from the [help center of the app](https://help.healthyapps.dev/en/health-auto-export/export-format). What it leaves out comes from open source receivers of the app, listed in [Sources of the format](#sources-of-the-format). Where those are thin, the rules below either hold whatever the app sends, or fail the import with a message that names what they met, rather than store wrong data.

## User stories

- As a user, I want my Verve dashboard to stay up to date without manual exports.
- As a user, I want clear instructions on how to configure the app.
- As a user, I want to know when sync stops working.

## Scope

### In scope

- JSON export format version 2: `metrics`, `workouts`, `symptoms`, `cycleTracking`, `heartRateNotifications`.
- Summarized (aggregated) and unsummarized metric data.
- Batch requests.
- Recommended automation setup documentation.
- Sync freshness tracking per user and automation.

### Out of scope

- Export format version 1 (its import fails with a message asking to switch to version 2).
- CSV export format (answered with `415`).
- `ecg`, `medications`, `stateOfMind` sections (counted as unsupported).
- Summarized sleep (counted as unsupported, see FR-6).

## Functional requirements

- **FR-1**: Endpoint `POST /api/v1/ingest/health-auto-export`, for a session or a token with the `ingest` scope, as the native push `POST /api/v1/ingest` ([Ingestion pipeline](ingestion-pipeline.md), Data and API notes). The app sends the token in the `Authorization` header configured in the automation.
- **FR-2**: The request behaves as the native push: the token is checked before the body is read, the body is streamed to the inbox, bounded by `VERVE_MAX_INGEST_BODY` (`413` when larger), `507` answers a full disk, and the server responds `202 Accepted` with the queued import, of origin `hae`, and its job `import.hae`, because the app's background tasks only have about 30 seconds. The request never parses the body.
  - A `Content-Type` other than `application/json` answers `415` with the code `unsupported_media_type` before the body is read, so that an automation set to CSV fails at once in the app.
  - Version 1 differs from version 2 in workouts only: a workout whose `activeEnergy` is a quantity object, where version 2 has `activeEnergyBurned` and the time series `activeEnergy` of FR-11, a route point with `lat`, or a workout without `id`. Since those can come hundreds of megabytes into the body, the job detects them, not the request: the import fails without retry at the first workout in version 1 shape, with a sample error message that tells to set Export Version to 2 in the automation. The records before it stay, whatever the size of the batches.
  - The job reads the body in one streaming pass, unlike the native push whose job checks the whole file first ([Ingestion pipeline](ingestion-pipeline.md) FR-6), since a payload of several hundred megabytes would be read twice. A body that is not JSON, whose top level has no `data` object, or whose section of FR-4 is not an array, fails the import without retry with a fixed reason as its sample error message, at the point where the job meets it: the records before it stay, as for version 1. A body that is not JSON at all, such as CSV, stores nothing.
- **FR-3**: The request records the headers of the app on the `client` of the import, before its job runs: `{"name": "Health Auto Export", "automationId": "...", "automationName": "...", "aggregation": "...", "period": "...", "sessionId": "..."}`, from `automation-id`, `automation-name`, `automation-aggregation`, `automation-period` and `session-id`, each left out when its header is missing or empty, and cut to 128 characters.
  - Each request is an import of its own, with its own inbox file, job and report. Batched requests sharing a `sessionId` are grouped in the import history (UX notes). Whether the requests of one batched run share `session-id` is not established, and the grouping holds either way: an import whose `sessionId` no neighbor shares is a row of its own.
- **FR-4**: Body structure: a top-level `data` object with arrays per data type: `metrics`, `workouts`, `symptoms`, `cycleTracking`, `heartRateNotifications`, `ecg`, `medications`, `stateOfMind`, each present only when the automation selected it and it has data. Dates use `yyyy-MM-dd HH:mm:ss Z` (`2024-02-06 14:30:00 -0800`), except where FR-12 says otherwise.
- **FR-5**: Metrics: each metric has `name` (snake_case, for example `step_count`, `active_energy`, `heart_rate`, `weight_body_mass`), `units` and `data` points. The adapter maps names to catalog types through the `hae` names of the catalog:
  - each type of `internal/catalog/catalog.yaml` lists under `hae` the names that the app gives it: metric names, symptom and cycle tracking names, and heart rate notification identifiers. Each value of a category type lists under `hae` the names of the app for it: sleep values, severities, cycle tracking values. Each activity type of `internal/catalog/activities.yaml` lists under `hae` the workout names of the app (`Outdoor Run`). A test checks that no name is listed twice in one list,
  - a name that the catalog does not list is counted as `unsupported` under the name as received, with a sample error message that names it, and never creates an uncurated type ([Storage and aggregates](data-storage-and-aggregates.md) FR-2): every name of the app stands for a HealthKit type, so an uncurated type would split one that the catalog knows by its identifier (`walking_running_distance` next to `distance_walking_running`). Adding the name to the catalog later starts storing it,
  - a category value that the catalog does not list for its type is invalid, as for any origin,
  - `blood_pressure` is the only health metric of the [supported data page](https://help.healthyapps.dev/en/health-auto-export/getting-started/supported-data) that no type lists, since the adapter writes it as its two types (FR-6).
- **FR-6**: Data point shapes handled:

  | Shape | Handling |
  |---|---|
  | `qty`, `date`, optional `start`, `end` and `source` | Quantity sample (FR-7 and FR-9 give its interval and source) |
  | `heart_rate`: `Min`, `Avg`, `Max` | Summarized: pre-aggregated point of value `Avg`, with min and max. Unsummarized: a raw sample of value `Avg` when `Min`, `Avg` and `Max` are equal, a pre-aggregated point on its source otherwise. A point without `Avg` is invalid |
  | `blood_pressure`: `systolic`, `diastolic` | Two samples (`blood_pressure_systolic`, `blood_pressure_diastolic`) of the same interval |
  | `sleep_analysis` unsummarized: `value` with `start` and `end`, or `startDate` and `endDate` | `sleep_analysis` category sample over that interval, of the value mapped by FR-5: `Awake` to `awake`, `In Bed` to `in_bed`, `Core` to `asleep_core`, `Deep` to `asleep_deep`, `REM` to `asleep_rem`, `Asleep` and `Unspecified` to `asleep_unspecified` |
  | `sleep_analysis` summarized: `totalSleep`, `asleep`, `core`, `deep`, `rem`, `awake`, `inBed` in hours, `sleepStart`, `sleepEnd`, `inBedStart`, `inBedEnd` | Not stored: counted as `unsupported` under `sleep_analysis`, with a sample error message that tells to turn Summarize Data off in the sleep automation |
  | `blood_glucose` with `mealTime`, `insulin_delivery` with `reason` | Quantity samples with the extra field in metadata, under its name in the payload |
  | `handwashing` and `toothbrushing`: `qty` in seconds, `value` (`Completed` or `Incomplete`), `start`, `end` | Category samples of `handwashing_event` and `toothbrushing_event`, the event types of HealthKit, over `start` and `end`, with `value` in metadata. A summarized point, whose `qty` is an average, is counted as unsupported under its name, since an event has no average |

  - Sleep is read by the shape of its points, whatever `automation-aggregation` says: the summarized shape gives no time to any stage, so stored segments would be invented, and would meet the XML sleep of the same night on the [Sleep page](page-sleep.md).
  - A point of another shape, such as `sexual_activity` with its counts per protection, is invalid, with a sample error message that names the metric.
- **FR-7**: Summarized data: a request is summarized when `automation-aggregation`, whatever its case, names a grouping of this table. `Default`, which every workouts automation sends whatever its time grouping, and a missing header make it unsummarized (FR-9). Another value fails the import without retry, with a sample error message that names it, since storing an interval of the wrong length on the summarized source would count it next to the raw samples of the same hours.

  | `automation-aggregation` | Length of a point |
  |---|---|
  | `Seconds` | 1 second |
  | `Minutes` | 1 minute |
  | `Hours` | 1 hour |
  | `Days` | 1 calendar day in the time zone of the user, a day point being dated at local midnight |
  | `Weeks` | 7 calendar days, as `Days` |
  | `Months` | 1 calendar month, as `Days` |
  | `Years` | 1 calendar year, as `Days` |

  - A point takes its `start` and `end` when it has both, and otherwise the interval from `date` of the length of the grouping.
  - Points of a summarized request are pre-aggregated, attached to the per-user synthetic source "Health Auto Export (summarized)" of kind `aggregated`, because HealthKit already deduplicated them across devices. The `source` string of the point, such as `Apple Watch`, is kept in its metadata as `{"source": "..."}`.
  - Sleep and the sections of FR-12 are read by the shape of their items, whatever the header.
- **FR-8**: Summarized points are upserted on `(user, type, synthetic source, start, end)`: a bucket sent again with a new value (for example the current hour, resent at the next sync) replaces the previous value, min and max ([Deduplication and source priority](data-deduplication-and-source-priority.md) FR-1).
- **FR-9**: Unsummarized points take their `start` and `end` when they have both, and otherwise `date` as an instant, the regular natural key and the source given in `source`.
  - A record without source, possible on iOS 27 and later for cumulative and heart rate data, and always for a cycle tracking item, is attached to the per-user source "Unknown (Health Auto Export)", whose kind is detected as for any source ([Deduplication and source priority](data-deduplication-and-source-priority.md) FR-2).
  - A `source` string is the name of the source, without device model. A `source` object, as workouts and heart rate notifications carry, gives its `name` as the name and its `identifier` as the bundle id.
- **FR-10**: Workouts (version 2) map to the stored workout of [Storage and aggregates](data-storage-and-aggregates.md) FR-4:

  | Field | Stored as |
  |---|---|
  | `id` | External id: workouts are idempotent on `(user, origin, id)`, see [Deduplication and source priority](data-deduplication-and-source-priority.md) FR-1 |
  | `name` | Activity type, through the `hae` names of the activity type catalog (FR-5). An unlisted name is stored as `other` with a warning, as storage FR-4 does |
  | `start`, `end`, `duration` | Start, end, duration in seconds |
  | `source` | Source, as in FR-9 |
  | `location` | Location type: `Indoor`, `Outdoor`, `Pool` and `Open Water` to `indoor`, `outdoor`, `pool` and `open_water`, compared as received, anything else or no location to `unknown` |
  | `isIndoor` | Indoor flag |
  | `distance`, `activeEnergyBurned`, `totalEnergy`, `elevationUp`, `elevationDown` | Distance, active energy, total energy, elevation gain and loss, converted by the pipeline (FR-2 stage 2) |
  | `heartRate.avg` and `heartRate.max`, or else `avgHeartRate` and `maxHeartRate` | Average and max heart rate |
  | `temperature`, `humidity`, `intensity` | The metadata entries `HKWeatherTemperature`, `HKWeatherHumidity` and `HKAverageMETs` that an XML workout has, each a string of its quantity and unit, as the XML export writes them (`6.5 degC`, `10.2 kcal/hr·kg`). The XML export writes a humidity of 83.42 percent as `8342 %`, so a humidity in `%` is multiplied by 100: `81 %` is stored as `8100 %` |
  | `metadata` | The other entries of its metadata |

  The other fields of the help center (speeds, cadences, swimming fields, effort scores, `splits`) are left out. `events`, `segments` and `laps`, whose shape nothing establishes, are left out too, and the workout stores no events.
  - The totals take the unit aliases and the percent rule of the Data and API notes, and the pipeline converts them to canonical units. The duration is in seconds.
  - A workout that is not an object, whose `start` or `end` is not a date of the app, with a field of this table of the wrong type, or a quantity without `qty`, is invalid, with a sample error message that names the field and never a value. The points of its series (FR-11) are stored all the same, on its source, since each stands on its own.
  - A route with a point that is not an object, or without `latitude`, `longitude` or a `timestamp` that is a date of the app, is left out, and its workout is stored without route and counted under `warnings`, as the XML import does with a route file that it cannot read ([XML import](ingestion-xml-import.md) FR-6). The route points outside the time range of the workout are dropped, and the workout counts under `warnings`, instead of being refused by the pipeline.
- **FR-11**: Workout time series:
  - an array of a discrete type becomes pre-aggregated points of that type on the source of the workout, each an instant at its `date`, with `Min`, `Avg` and `Max` for heart rate items and the value of `qty` for the others: `heartRateData` and `heartRateRecovery` as `heart_rate`, `cyclingCadence`, `cyclingPower` and `cyclingSpeed`. They are instants because the header of a workouts automation never names the grouping of its series. An hourly metrics automation leaves the minute heart rate of a workout nowhere else. The points follow their workout in the records of the payload, each at the byte offset of its item. An item that is not an object, or without `Avg` (heart rate) or `qty`, or whose `date` is not a date of the app, is an invalid sample of the type of its series, and so is a series whose value is not an array,
  - an array of a cumulative type is not stored and counted nowhere: `stepCount`, `activeEnergy`, `basalEnergy`, `walkingAndRunningDistance`, `cyclingDistance`, `swimDistance`, `swimStroke`. They are the HealthKit samples that the metrics automation and the XML import bring, on the same source, since a name without device model matches the XML source of that name ([Deduplication and source priority](data-deduplication-and-source-priority.md) FR-2). The value of a raw sample is in its natural key (dedup FR-1), so a reading converted from another unit would be a new sample, counted twice in the hours of the workout,
  - `route` points (`latitude`, `longitude`, `altitude`, `speed`, `course`, `horizontalAccuracy`, `verticalAccuracy`, `timestamp`) become the workout route.
- **FR-12**: Symptoms, cycle tracking and heart rate notifications are stored as category samples of their catalog types, through the `hae` names of FR-5:
  - a symptom (`name`, `severity`, `start`, `end`, `cycleStart`, `userEntered`, `source`) is a sample of the type of its `name`, of the value of its `severity`, from `start` to `end`, with the metadata entry `HKMenstrualCycleStart` of value `1` when `cycleStart` is true,
  - a cycle tracking item (`name`, `value`, `start`, `end`, `isCycleStart`) is a sample of the type of its `name`, of the value of its `value`, an empty value standing for the only value of its type, with `HKMenstrualCycleStart` when `isCycleStart` is true. It has no source (FR-9),
  - a heart rate notification (`heartNotification`, `start`, `end`, `threshold`, `source`, `heartRateData`) is a sample of the event type of its `heartNotification`, from `start` to `end`, with `threshold` in its metadata. Its `heartRateData`, dated in Unix epoch seconds, is not stored, since the heart rate metric brings those readings,
  - a name or an identifier that the catalog lists no category type for is counted as `unsupported` under the name as received, with a sample error message that names it. A value that the catalog does not list for its type, such as an empty value of a type with several values, is invalid. The help center lists the identifier `high_heart_rate_notification` only: `low_heart_rate_notification` and `irregular_heart_rhythm_notification` follow its pattern,
  - the names of the help center for the values of a type are its `hae` names: `Positive/Peak` and `High` of an ovulation test are the luteinizing hormone and estrogen surges, `Inconclusive` of a pregnancy test is `indeterminate`, `No Flow` and `Unspecified Flow` of a menstrual flow are `none` and `unspecified`. The `Protected`, `Unprotected` and `Unspecified` of a sexual activity are names of its only value, since the sample of HealthKit has no other value and Verve keeps no protection,
  - each item of `ecg`, `medications` and `stateOfMind` is counted as `unsupported` under the identifier that [Storage and aggregates](data-storage-and-aggregates.md) FR-1 lists for it, `HKDataTypeIdentifierElectrocardiogram`, `HKMedicationDoseEventTypeIdentifierMedicationDoseEvent` and `HKDataTypeIdentifierStateOfMind`, as an XML import counts them.
- **FR-13**: Each user has the freshness of each automation, by `automation-id`, in `hae_automations` (Data and API notes):
  - the transaction that creates the import of a request with an `automation-id` creates or updates its row, with the name of the request and `lastRequestAt`. The transaction that completes its import sets `lastCompletedAt`, and `lastDataAt` when the import received at least one record. A request without `automation-id` updates no row,
  - `lastDataAt` is apart from `lastCompletedAt` because a locked iPhone sends empty payloads that complete, while an automation of rare events completes without data and is not stale. The `sync.stale` event of [Notifications](notifications.md) reads `lastDataAt`,
  - a user can forget an automation removed from the app, so that it stops looking stale. A later request of that automation creates its row again.
- **FR-14**: The [setup guide](../guides/health-auto-export.md), which the "Connect Health Auto Export" wizard follows, recommends these automations, all with the REST API destination, Export Format JSON, Export Version 2, Date Range "Since Last Sync", Batch Requests on, and the header `Authorization: Bearer <token>`. It names the settings as the app does:

  | Automation | Data | Settings | Cadence |
  |---|---|---|---|
  | Verve metrics | Health Metrics, all except sleep analysis | Summarize Data on, Time Grouping hours | Every hour |
  | Verve sleep | Health Metrics, sleep analysis only | Summarize Data off | Daily, mid-morning |
  | Verve workouts | Workouts, with route data and workout metrics | Workout Metrics time grouping minutes | Every few hours |
  | Verve events | Symptoms, cycle tracking, heart rate notifications | Default | Daily |

- **FR-15**: The guide explains trade-offs: hourly grouping keeps payloads small but limits intraday resolution; minute grouping for workout metrics gives finer workout charts with larger payloads; summarized sleep is not stored (FR-6).

## UX notes

- "Connect Health Auto Export" wizard: create token, show URL and header, show the recommended automations, then wait for the first request and confirm "First data received".
  - In M1, the Health Auto Export page opens it in a dialog of four steps, each announced by a heading, "Step 1 of 4: Create the token", that takes the focus when its step shows:
    1. the name of the token, "Health Auto Export" by default, which creates a token with the scopes of the Health Auto Export preset ([API tokens](api-tokens.md) FR-10),
    2. the URL, the origin of the page followed by `/api/v1/ingest/health-auto-export`, the header key `Authorization` and its value `Bearer <token>`, each with a copy button, with the reminder that Verve shows the token only once. Where the browser gives no clipboard, the wizard says to copy them by hand,
    3. the four automations of FR-14 and the settings shared by every automation with the reason of each, as the [setup guide](../guides/health-auto-export.md) gives them, with a link to the guide that opens in a new tab,
    4. the automations, fetched every 5 seconds, with "Waiting for the first request" until one has a last request after the wizard opened, then "First request received", and "First data received" once one of those has a last data after the wizard opened. A link leads to the imports page, whose report tells why an import failed.
  - The token is held by the wizard only, never in the query cache, and leaves memory when the wizard closes, at any step. A token already created stays on the tokens page.
- Sync status widget in settings and on the Today page (see [Today page](page-today.md)): last data per automation, with warning colors.
  - In M1, the Health Auto Export page of the account settings, `/settings/health-auto-export` ([Accounts and administration](accounts-and-administration.md), UX notes), lists the automations of `GET /api/v1/ingest/health-auto-export/automations` with their name, last request and last data, in the timezone of the user, without warning colors. Each has a "Forget" action behind a confirmation, which explains that an automation still active in the app comes back with its next request (FR-13). The page starts the "Connect Health Auto Export" wizard, and without any automation it explains what Health Auto Export does and offers the wizard.
  - The warning colors, which need staleness thresholds, come with the Today widget of M2 and `sync.stale` of [Notifications](notifications.md) in M3.
- The imports page ([Ingestion pipeline](ingestion-pipeline.md), UX notes) shows the automation name of a Health Auto Export import as its client, and shows consecutive imports of one `sessionId` as one row with the sum of their counters, which expands to each import.

## Data and API notes

- Types and activity types: the `hae` names of `internal/catalog/catalog.yaml` and `internal/catalog/activities.yaml` (FR-5), covered by tests with the fixture payloads.
- Units: the `units` of the payload, since the app lets users choose unit preferences, matched against the [Units table](../architecture.md#units) as for any origin. Before the pipeline, the adapter translates the strings of the app that HealthKit writes otherwise: `bpm` to `count/min`, `mph` to `mi/hr` and `kmph` to `km/hr`. A `%` value is a percent, from 0 to 100, divided by 100 before the pipeline, since HealthKit and the pipeline write percentages as fractions. An unknown unit is invalid, as for any origin.
- `hae_automations`: user (`ON DELETE CASCADE`), automation id as the `client` of the import records it, cut to 128 characters, name, `last_request_at`, `last_completed_at`, `last_data_at`, with the primary key `(user_id, automation_id)`. Account deletion removes the rows with the user.
- Endpoints:
  - `GET /api/v1/ingest/health-auto-export/automations` lists the automations of the user, newest request first, for a session or a token with the `read` scope, as `{"items": [...]}` without paging, since the list stays short by nature. A token with only the `ingest` scope answers 403. An automation has `id`, `name`, `lastRequestAt`, and `lastCompletedAt` and `lastDataAt`, each left out until set.
  - `DELETE /api/v1/ingest/health-auto-export/automations/{id}` forgets an automation, for a session only (a token answers 401), with the CSRF header and `Origin` check of every state-changing request, and answers `204`. An id that the user does not have answers 404 `not_found`.
- Job kind `import.hae`, with the payload and the serial key of every import job ([Ingestion pipeline](ingestion-pipeline.md), Data and API notes).
- Fixtures: synthetic payloads in `internal/ingest/healthautoexport/testdata`, written from the help center and the sources below: summarized and unsummarized metrics, unsummarized and summarized sleep, workouts with routes and series, events, a batched run of several requests, and a version 1 workout.

### Sources of the format

No request of the app is captured for Verve. Beyond the [help center](https://help.healthyapps.dev/en/health-auto-export/export-format), the facts come from open source receivers of the app, as of 2026-12:

- [zdrowskit `src/http_ingest.py`](https://github.com/Alchemication/zdrowskit/blob/main/src/http_ingest.py), written against app version 20261023.1: `automation-aggregation` is `Hours` or `Days` for a metrics automation, and `Default` for every workouts automation whatever its Minutes or Seconds setting. `automation-id` and `session-id` are UUIDs, and `automation-period` is always sent. A day grouping dates its points at local midnight. Its unit table accepts `bpm`, `mph` and `kmph`, and stores percentages as percents.
- [amide `app/health/parse.py`](https://github.com/Xsatc77/amide/blob/main/app/health/parse.py) matches the grouping values whatever their case.
- [mattppal/tools samples](https://github.com/mattppal/tools/tree/main/tools/activity/samples): an unsummarized sleep point carries `start`, `end`, `startDate` and `endDate` with the same times. A workout carries `source` as `{"name": "...", "identifier": "com.apple.health.<uuid>"}`, both `heartRate` and `avgHeartRate` and `maxHeartRate`, and route points with the fields of the help center.
- [bem-estar fixture](https://github.com/luiz-izidoro/bem-estar/blob/main/tests/fixtures/hae_v2_sample.json): `heart_rate` in `bpm`.

Not established: whether the requests of one batched run share `session-id`, the keys of an unsummarized `heart_rate` or `step_count` point, whether the app writes percentages as percents for every metric, and the shape of workout `events`, `segments` and `laps`. The percent rule is the only one of these that stores data on a guess: the first real payload confirms it.

## Edge cases

- iPhone locked when the automation runs: HealthKit is unavailable and the app sends nothing or an empty payload, whose import completes without data and leaves `lastDataAt` as it was (FR-13). "Since Last Sync" fills the gap on the next run.
- Payloads of several hundred megabytes after a long gap: streamed to disk, then processed.
- The same data received summarized (Health Auto Export) and raw (XML import) for the same hours: handled by per-bucket source selection, the `aggregated` source winning by default, no double counting.
- The same workout through an XML import and Health Auto Export: two workouts of the same source, flagged as duplicates ([Deduplication and source priority](data-deduplication-and-source-priority.md) FR-11).
- Duplicate deliveries by the app's retries: absorbed by idempotency.
- Version 1 payload: the request answers `202`, and the import fails at its first version 1 workout with a message explaining how to switch to version 2 (FR-2).
- A new grouping of the app, a new metric name or a new unit: the import fails or counts the records as unsupported or invalid, with a message that names what it met, until Verve learns it (FR-5, FR-7).

## Acceptance criteria

- [ ] Fixture payloads (summarized, unsummarized, workouts with routes, batched) import correctly.
- [ ] Resending a summarized hour with a larger value updates it instead of duplicating it.
- [ ] The endpoint responds in under 2 seconds for a 100 MB payload on a Raspberry Pi 4 (processing continues asynchronously).
- [ ] Combining an XML import and Health Auto Export data for the same period does not double count steps or workouts.
- [ ] A version 1 payload, a CSV body and an unknown grouping each fail with a message that tells what to change in the automation.

## Future ideas

- Support for `stateOfMind` and `medications` sections.
- Support for summarized sleep, as night totals without stages.
- Automatic detection of a misconfigured automation (for example summarized sleep) with a suggestion in the UI.
