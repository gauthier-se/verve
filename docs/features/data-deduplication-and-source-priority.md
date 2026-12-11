# Deduplication and source priority

- **Status:** Planned
- **Milestone:** M1
- **Related:** [Ingestion pipeline](ingestion-pipeline.md), [Storage and aggregates](data-storage-and-aggregates.md), [Health Auto Export endpoint](ingestion-health-auto-export.md), [Sleep page](page-sleep.md), [Workouts](page-workouts.md)

## Summary

Two problems make naive sums wrong: the same data arrives several times (re-imports, overlapping syncs), and several devices record the same activity (iPhone and Apple Watch both count steps). Verve makes every import idempotent and, when aggregating, selects one source per metric and per hour according to a priority list, as the Health app does.

## User stories

- As a user, I want re-imports and overlapping syncs to never create duplicates.
- As a user wearing an Apple Watch, I want my step count to match the Health app, not twice that.
- As a user, I want to choose which device to trust for each metric.

## Scope

### In scope

- Natural keys and upsert rules per record origin.
- Source registry, source kind detection, merging renamed sources.
- Per-metric source priority with sensible defaults.
- Per-bucket source selection for aggregates.
- Duplicate workouts and sleep sessions across sources.

### Out of scope

- Sub-hour source arbitration (future).

## Functional requirements

- **FR-1**: Natural keys:

  | Record | Key | On conflict |
  |---|---|---|
  | Sample with uuid (native) | `(user, uuid)` | Ignore, or update if the value changed |
  | Raw sample without uuid (XML, unsummarized Health Auto Export) | `(user, type, source, start, end, value, category value)` | Ignore (duplicate) |
  | Pre-aggregated point (summarized Health Auto Export) | `(user, type, source, start, end)` | Replace value, min and max |
  | Workout with external id | `(user, origin, external id)` | Update |
  | Workout without external id (XML) | `(user, activity type, source, start, end)` | Ignore |

  - The pipeline computes the natural key of each sample as a hash and chooses its rule. The key of a sample with a uuid is derived from the uuid, so that one unique index on `samples (user_id, natural_key)` covers every sample. Samples are stored in batches, in order: a sample whose key appeared earlier in its batch meets that one as stored.
  - Update if the value changed compares the value, min, max and category value, and when one of them differs replaces all four and counts the sample as updated, otherwise as a duplicate. Replace replaces the value, min and max, and always counts the sample as updated. Neither changes the other fields of the stored sample, its start included.
  - Update, for a workout with an external id, compares every field of the stored workout but the import id. When one of them differs, it replaces every field but the id, so that the route of the workout stays attached, and counts the workout as updated. Otherwise it changes nothing, the import id included, and counts the workout as a duplicate, so that a source that sends its workouts again, as Health Auto Export does on each sync, rewrites nothing. A route is stored with an inserted or updated workout, replacing the one it had, and with a duplicate only when the stored workout has none, so that a route sent after its workout is kept.
  - A batch with an invalid sample, such as a type that does not exist or a source of another user, is refused as a whole, and nothing of it is stored.

- **FR-2**: Sources are registered per user from the source name, bundle id and device information when available.
  - The identity of a source is `(user, name, device model)`. The name is compared as received. The device model is the `model` of the HealthKit device (for example `Watch` or `iPhone`), from the `device` string of the XML export or the model of the native format, and is empty when unknown, as in Health Auto Export payloads, which carry only a name.
  - A record with a device model matches the source of that identity. Otherwise it matches the source of that name without model, which then takes the model, and otherwise it creates a source.
  - A record without device model matches the only source of that name. When several sources have that name, it matches the one without model. Otherwise it creates a source without model.
  - An identity without model that takes a model, of a source or of an alias, leaves behind an alias of that name without model on the same source. So does a record without device model that matches the only source of that name, when no source or alias of that name is without model. That alias keeps matching the records of that name without model and never takes a model: a record with another model creates a source, as before. A record thus lands in the same source whatever the order of the records of an import, and importing the same export again inserts nothing, even when the records of a name without model come before and after those with a model, or between those of two models.
  - Bundle id, device name, manufacturer, and hardware and software versions are recorded on the source, but are not part of its identity. The aliases of merged sources (FR-3) are matched by the same identity: a record whose identity is an alias lands in the source of the alias, and an alias without model takes the model as a source does. No identity is both an alias and a source of the same user.
  - Each source records when it was first and last seen, from the time the pipeline gives for the records of the source: the latest start of its records in a batch, since the pipeline resolves each source once per batch. First seen never moves, and last seen never moves back. A record not older than last seen replaces the details of the source with those it carries, and an older record only fills the details that the source lacks. A record without a detail, such as the name only payloads of Health Auto Export, never clears it.
  - Each source gets a detected kind: `watch`, `phone`, `scale`, `ring`, `app`, `manual`, `aggregated`, `unknown`. Adapters give `aggregated` to their synthetic sources. Otherwise the first rule that matches the source of a record gives its kind:
    1. A known smart scale or smart ring vendor, from a table in code of the bundle ids and source names of its apps: `scale` or `ring`. Bundle ids match exactly, names whatever their case. A scale reading written through the phone app of its vendor is thus `scale`.
    2. The Health app, the source of the entries made by hand: `manual`. It is known by its bundle id `com.apple.Health`, matched exactly, or, as in XML exports that carry no bundle id, by the name `Health`, whatever its case, with the device model `iPhone`. The `HKWasUserEntered` metadata is not used, since it describes a sample, not its source, and third-party apps set it too.
    3. The device model, from the XML `device` string (model field) or the native format: `watch` for `Watch`, `phone` for `iPhone`.
    4. A bundle id outside `com.apple.`, as written by a third-party app such as a running or nutrition app: `app`.
    5. Without device model, as in Health Auto Export payloads, a name that contains `Apple Watch` or `iPhone`, whatever its case, such as "Camille's Apple Watch": `watch` or `phone`. It comes after the bundle id, which is the stronger evidence.
    6. Otherwise `unknown`. A third-party app known only by its name, as in XML exports and Health Auto Export payloads, is `unknown`: no table of app names is kept, and FR-4 ranks `unknown` as an app.

    The kind can be corrected by the user. The detected kind follows the records as the details do, `unknown` counting as a missing kind. A kind corrected by the user is kept.
- **FR-3**: Users can rename the display name of a source and merge sources (for example the same Apple Watch recorded under an old and a new device name). Merging is an alias: future data from either name lands in the merged source, and aggregates are recomputed.
  - A merge moves millions of rows for years of watch data, so it runs as a job. The request sets, in one transaction, the merged sources as merged into the target and queues a `sources.merge` job, with the serial key `import:<user id>` so that no import runs meanwhile. From then on, a record whose identity is a merged source lands in the target, as for an alias.
  - The job moves the samples and workouts of the merged sources to the target in batches, and computes again the natural key of each moved record whose key holds the source (FR-1). Otherwise re-importing an old export would compute keys with the target and store every record a second time. A moved record whose new key is already stored is removed as a duplicate, with the data availability, dirty ranges and source counts that any removal updates. The key of a sample with a uuid and of a workout with an external id holds no source, and stays.
  - Each batch is a transaction that moves the samples, then the workouts, of a merged source, and evaluates again the duplicate groups of the workouts it moves or removes, as every batch does (FR-11), so that the duplicate workouts of the target are evaluated again once they are all on it. A batch only finds the records still on a merged source, so that a job stopped at any point resumes where it stopped.
  - Once the last batch is committed, each merged source is replaced by an alias of its identity in the transaction that deletes it, its own aliases becoming aliases of the target, and the same transaction recomputes in full every type that the target has samples of (FR-8). Until then, the sources API shows the merge as in progress.
  - Before it deletes the merged source, whose deletion would remove its block rules, that transaction moves them to the target ([Deletion and block rules](data-deletion-and-block-rules.md), edge cases): a source or source and type rule takes the target, and a record rule takes it with its key computed again as for a moved record, the key of a uuid or an external id staying as it is. A moved rule equal to one that the target already has is removed, and its count of blocked records added to that one. Otherwise re-importing an old export would bring back the records that the rules of the merged source blocked.
  - The target keeps its display name and kind. The merged sources leave the priority lists they were in. Merges record no audit event.
- **FR-4**: Each metric type has an ordered priority list of sources per user, plus an "ignored" section. Default ordering when no user choice exists:
  - activity and energy metrics: `aggregated`, then `watch`, then `ring`, then `phone`, then other apps, then `manual`,
  - body measurements: `scale`, then apps, then `manual`,
  - nutrition: apps in order of first appearance, then `manual`,
  - other metrics: `aggregated`, then `watch`, then `ring`, then `phone`, then others.

  Apps are the sources of kind `app` or `unknown`, since a third-party app known only by its name is `unknown` (FR-2).

  - The display group of a type in the catalog ([Storage and aggregates](data-storage-and-aggregates.md) FR-1) gives its list: `activity` the activity and energy list, `body` the body list, `nutrition` the nutrition list, and every other group, uncurated types included, the other list.
  - Kinds that a list does not name come after the kinds it names, in the order of the other list. Sources at the same position are ordered by first seen, oldest first, then by id, which gives apps their order of first appearance.
- **FR-5**: New sources are appended at the end of the default position for their kind, and the user is notified in the UI ("New source detected: ...").
  - `source_priorities` stores only the order and the ignored sources that the user set, and has no row for a type until they set one. A source missing from the stored order, such as one seen since, takes its place at read time: after the last stored source whose kind comes at or before its own in the default list of the type, and first when there is none. The pipeline never writes priorities.
  - The notice belongs to the sources screens, which read the first seen time of each source from the sources API.
- **FR-6**: Aggregation selects, for each user, metric and hourly bucket, the highest priority non-ignored source that has data in that bucket. Only that source's samples contribute to the bucket. An ignored source never contributes, and a bucket that only ignored sources have data in has no aggregate row.
- **FR-7**: For discrete metrics, the user can switch a metric to "combine sources" mode, where all non-ignored sources contribute (useful when two scales are used alternately). Setting it on a cumulative or category type answers `422` with the stable message `combine_not_discrete`.
- **FR-8**: Changing priorities, ignoring a source or merging sources triggers recomputation of the affected aggregates.
- **FR-9**: Raw sample views (metric explorer table, workout detail) always show the source of each sample and whether it is used in aggregates, as the raw samples API gives it ([Storage and aggregates](data-storage-and-aggregates.md) FR-12).
- **FR-10**: Sleep: for each night, sleep stages come from the highest priority source with sleep data for that night (see [Sleep page](page-sleep.md)).
- **FR-11**: Workouts: two workouts from different sources or different origins with the same activity family (the family of their activity type in the activity type catalog, see [Storage and aggregates](data-storage-and-aggregates.md) FR-4) overlapping by more than 80 percent of the shorter one are flagged as duplicates. The lower priority one is hidden from lists and totals but kept, and can be shown or promoted. Between two workouts of the same source, for example received through both an XML import and Health Auto Export, the one with a route is kept, then the one imported first.
  - Workouts have no metric type, so no priority list of FR-4 applies to them. Workouts of different sources are ranked by the kind of their source in the default activity and energy list, then by first seen of their source, then by source id, as FR-4 orders sources: a Strava copy of an Apple Watch run loses to the watch. Ranking two sources of the same kind and first seen by source id, rather than by workout id, keeps one order with the rule of a single source, whose workouts are ranked by route, then by workout id, the one imported first having the lower id. Each workout duplicates the first kept workout in that order that it overlaps as above, so that in a group of three or more, each duplicate points to the kept one. The workouts page (M2) lets the user show a hidden workout and promote it.
  - `workouts.duplicate_of` holds the id of the kept workout of a duplicate, and is empty for a kept one. It references no workout, and an index on `workouts (user_id, duplicate_of)` finds the duplicates of a kept workout. The workouts list of the store leaves the duplicates out unless asked for them.
  - The transaction of each batch evaluates again the duplicate groups of the workouts it stored, updated or removed, a route stored with a duplicate included, so that removing a kept workout makes the next one kept. A group starts with those workouts and the duplicates of each of them, so that the duplicates of a kept workout moved away are evaluated too, and grows with the workouts that one of the group duplicates, read through the index on `workouts (user_id, start_at)` from the start of each workout widened by the longest duration of the group. A longer workout that starts before that is evaluated when it is next written. The workouts stored before duplicate detection are evaluated when a workout of their group is next written.

## UX notes

- "Sources" settings page: list of sources with kind, sample count, first and last seen, rename and merge actions.
  - The page lives at `/settings/sources` ([Accounts and administration](accounts-and-administration.md), UX notes). It lists the sources by display name, each with its name and its device model when they differ from its display name. Dates are shown in the timezone of the user, and a source first seen in the 7 days before the page opened is marked "New", in text, which is the notice of FR-5. A user without sources is told that they appear with the first import, with a link to the imports page.
  - The actions on a source are in one menu per source, each behind a dialog. A failed change keeps its dialog open with its error, translated from its code, and a change that succeeded shows the source as the API answered it.
  - Rename sets the display name, from 1 to 64 characters, without the spaces around it: an empty or longer name is refused before it is sent. The kind is chosen among the kinds of FR-4, and the page says that a change recomputes the types of the source. The kind that the source has cannot be sent, so that confirming without a change does not keep a detected kind as set by the user.
  - Merge: the user selects two sources or more, each with the box of its row, and picks the target among them in one dialog, none chosen at first, which then names the target and the sources merged into it (FR-3). Each target offered shows its kind and sample count. Once the merge is set, the selection is cleared, the page says that the merge runs in the background, and fetches the list again. A source whose `mergedInto` is set shows "Merge in progress", without actions and without a box, and the page fetches the list again every 5 seconds while one does, since a member cannot read jobs.
  - Each source has the "Delete data" action of [Deletion and block rules](data-deletion-and-block-rules.md) (UX notes).
- Per-metric priority editor: drag and drop list, accessible from the metric explorer ("Sources used") and from settings.
  - In settings, `/settings/priorities` lists the metric types that the user has data of, from the data availability of `GET /api/v1/metrics`, by their translated name, an uncurated type by its identifier, sorted by name for the language of the user. Each opens the editor of its type at `/settings/priorities/$type`, the page that the metric explorer of M2 links to. A user without data is told that the types appear with the first import, with a link to the imports page.
  - The editor shows, under the translated name of its type, the order and the ignored sources of `GET /api/v1/metrics/{type}/sources`, each with its display name and translated kind. A key that `GET /api/v1/metrics` does not list shows the not-found page. The sources in order are moved by drag and drop with dnd-kit, each by its handle, and with its keyboard sensor (Space to pick a source up, the arrow keys to move it, Space to drop it, Escape to cancel), so that a keyboard and a screen reader can move a source too, with a translated announcement of each step. A source can be moved to and from the ignored section: each source in order has a button that moves it to the end of the ignored section, and each ignored source one that moves it to the end of the order, whose button then takes the focus. The combine mode of FR-7 is offered on a discrete quantity type only. The page marks the changes as unsaved until they are saved or undone, and offers neither without a change. Saving sends the whole list with one `PUT`, and the page says that the type is being recomputed. Its errors are translated from their code, and a failed save keeps the changes on the page.
  - dnd-kit is imported only by the sortable list component of the editor, as the chart library is only by its wrappers.
- The metric explorer can show a stacked breakdown by source with the selected source highlighted per bucket.

## Data and API notes

- Tables: `sources` (unique `(user_id, name, device_model)`, the model being an empty string when unknown), `source_aliases` (with a flag that tells the alias without model left behind by FR-2, which takes no model), `source_priorities` (user, type, combine flag), a row per type whose priorities the user set, and `source_priority_entries` (user, type, source, ignored flag, position), a row per ordered or ignored source. An entry references `sources (user_id, id)` with `ON DELETE CASCADE`, so that a deleted source, as a merge deletes (FR-3), leaves every list. Setting priorities refuses a source of another user, a source that does not exist, and a source listed twice, ordered and ignored included, and stores nothing then.
- `sources.merged_into` holds the target of a merge in progress (FR-3), and is empty otherwise.
- `source_stats` (user, source, count), primary key `(user_id, source_id)`, holds the sample count of each source, which the sources list reads. It is maintained in the transactions that maintain `sample_stats` ([Storage and aggregates](data-storage-and-aggregates.md), Data and API notes), with the same exception for account deletion: `sample_stats` is kept per type and cannot give it, and counting the samples of a watch over ten years on each request would scan millions of index entries.
- `POST /api/v1/sources/merge` takes `{"targetId": id, "sourceIds": [ids]}` and answers `202` without body once the merge is set and its job queued (FR-3). A target among the sources answers 422 `target_among_merged`, an empty list or a source listed twice 422 `validation_failed`, a source of another user or that does not exist, as target or merged, 404, and a source already in a merge in progress, as target or merged, 409 `merge_in_progress`. Nothing changes then.
- Endpoints: `GET /api/v1/sources`, `PATCH /api/v1/sources/{id}`, `POST /api/v1/sources/merge`, `GET/PUT /api/v1/metrics/{type}/sources`.
  - The reads accept a session or a token with the `read` scope. The changes are for a session only: a token answers 401 `unauthorized`, as for every operation for sessions only ([API tokens](api-tokens.md)). A source of another user, or an id that no source has, answers 404, and so does a type that does not exist, or an uncurated type without samples of the user, as for the series ([Storage and aggregates](data-storage-and-aggregates.md) FR-11). Renaming, setting a kind and setting priorities record no audit event.
  - `GET /api/v1/sources` answers `{"items": [...]}` without paging, sorted by id. Each source has `id`, `displayName`, `name`, `deviceModel` (empty when unknown), `kind`, `kindSetByUser`, `firstSeenAt`, `lastSeenAt`, `sampleCount`, from `source_stats`, 0 for a source without samples, and `mergedInto`, the id of the target of its merge in progress, null when it is in none as merged.
  - `PATCH /api/v1/sources/{id}` takes `{"displayName": "...", "kind": "..."}`, each optional, and answers the source. A display name of 1 to 64 characters renames the source and recomputes nothing. A kind is stored as set by the user, and when it differs from the kind of the source, every type that the source has samples of is recomputed in full (Storage and aggregates FR-10), whether the user stored its priorities or not, since the kind places a source left out of a stored order (FR-5). An empty or longer display name, or an unknown kind, answers 422 `validation_failed`.
  - `GET /api/v1/metrics/{type}/sources` answers `{"order": [...], "ignored": [...], "combine": false}`, each source with `id`, `displayName` and `kind`: the order resolved by FR-4 and FR-5 of the sources of the user that have samples of the type or are stored in its priorities. A source with neither selects nothing and is left out.
  - `PUT /api/v1/metrics/{type}/sources` takes `{"order": [ids], "ignored": [ids], "combine": false}`, stores it and recomputes the type in full in the same transaction, and answers the priorities as `GET` does. A source of another user or that does not exist answers 422 `source_unknown`, a source listed twice, ordered and ignored included, 422 `source_listed_twice`, and the combine mode on a type that is not discrete 422 `combine_not_discrete` (FR-7). Nothing is stored then.

## Edge cases

- Watch not worn for part of an hour while the phone counted steps: the hour uses the watch only, so a few steps can be missed. This is the accepted trade-off of hour granularity, documented in the UI help.
- Summarized Health Auto Export data and raw XML data for the same hours: the `aggregated` source wins by default, no double counting.
- A source that changes kind (phone app moved to watch): user correction persists.
- Sources with identical names on two different devices: separated by device model (FR-2). A record of that name without model goes to the source of that name without model, or creates it.

## Acceptance criteria

- [ ] Daily steps computed from an export containing both iPhone and Apple Watch samples are within 2 percent of the Health app's daily total for the same days.
- [ ] Moving a source up in priority changes the aggregates after recomputation.
- [ ] Merging two sources makes their samples appear as one source everywhere.
- [ ] A Strava copy of an Apple Watch run is flagged as a duplicate and excluded from weekly volume.

## Future ideas

- Finer arbitration at 5 or 15 minute granularity, closer to the Health app's interval-based logic.
