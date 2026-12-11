# Deletion and block rules

- **Status:** Planned
- **Milestone:** M1
- **Related:** [Ingestion pipeline](ingestion-pipeline.md), [Storage and aggregates](data-storage-and-aggregates.md), [Deduplication and source priority](data-deduplication-and-source-priority.md), [Job worker](platform-jobs.md), [Audit log](audit-log.md), [Accounts and administration](accounts-and-administration.md)

## Summary

Users can delete targeted data and block data from coming back. Because Health Auto Export keeps resending recent data and XML re-imports contain the full history, a plain deletion would be undone by the next import. Deleting therefore creates a block rule by default, and block rules can also be created proactively.

## User stories

- As a user, I want to remove an aberrant weigh-in (150 kg) and never see it again.
- As a user, I want to remove everything an old app wrote to my weight, and stop it for good.
- As a user, I want to never store a category of data at all (for example cycle tracking).
- As a user, I want to delete a duplicated workout.

## Scope

### In scope

- Targeted deletion of samples and workouts.
- Block rules at record, source, type and source plus type levels, with optional time range.
- Block rules management page.

### Out of scope

- Undo of a deletion (backups are the safety net).
- Deleting data in Apple Health (Verve never writes to HealthKit).
- Account deletion (see [Accounts and administration](accounts-and-administration.md)).

## Functional requirements

- **FR-1**: Deletion targets:
  - records: one or several selected samples (from the metric explorer table) and workouts, up to 5,000 in one deletion, the largest page of the raw samples API. They are removed in the request, so that a deleted sample is gone at once, even while an import runs. A record that no longer exists, deleted twice or removed meanwhile, is skipped and counted nowhere,
  - a scope: all samples of a source, of a type, or of a source and type, optionally restricted to a time range on the record start (FR-4). A scope with a source and no type also removes the workouts of the source, so that what it removes is what its source rule blocks. A scope runs as a job (FR-7).

  A removed workout takes its route with it and leaves its duplicates ([Deduplication and source priority](data-deduplication-and-source-priority.md) FR-11), the next one becoming kept.
- **FR-2**: The deletion dialog shows the number of samples and workouts affected and the time range before confirmation, from a preview that removes nothing (Data and API notes).
- **FR-3**: Option "Block from future imports" is checked by default. When checked, the deletion creates its rules, with the origin `deletion`, in the transaction of the request: a record rule for each record removed, and for a scope the rule of its level with its time range, before its job runs, so that the remaining batches of an import that runs meanwhile are blocked. A rule equal to one the user already has, by its natural key for a record rule, and by level, source, type and time range otherwise, is not created again. When unchecked, the data can come back with the next import that contains it.
- **FR-4**: Block rule levels:

  | Level | API name | Matches |
  |---|---|---|
  | Record | `record` | One sample or one workout by its natural key ([Deduplication and source priority](data-deduplication-and-source-priority.md) FR-1), derived from its uuid or external id when it has one |
  | Source | `source` | Every sample and workout from a source, its aliases included |
  | Type | `type` | Every sample of a metric type, any source |
  | Source and type | `sourceAndType` | Samples of a type from a given source |

  A workout has no metric type, so that only record and source rules match workouts. Source, type and source and type rules can carry a time range on the record start, `from` included and `to` excluded, as RFC 3339 instants, each bound optional. A record rule has none.
- **FR-5**: Block rules of the source, type and source and type levels can be created without deleting anything, from the rules page or from the metric explorer ("Never store this metric"), with the origin `manual`. Creating such a rule asks whether existing matching data should also be deleted: if so, the request that creates it also queues the deletion of its scope (FR-7). Record rules come only from deletions.
- **FR-6**: Rules are applied by the ingestion pipeline to every origin (XML, Health Auto Export, native, CLI). Each batch reads the rules of its user in its own transaction, without a cache across batches: the rules of the source, type and source and type levels, and the record rules whose key is among the keys of the batch. A rule created during an import, by the server or next to a CLI import in another process, thus applies from the next batch. Blocked records are counted in import reports ([Ingestion pipeline](ingestion-pipeline.md) FR-3).
- **FR-7**: A scope runs as the job `data.delete`, which removes what the scope matches when it runs, then triggers aggregate recomputation for the affected types and ranges through the dirty ranges of what it removes ([Storage and aggregates](data-storage-and-aggregates.md) FR-9), as well as dependent computations once they exist (sleep nights and records in M2, energy estimates in M3). The job shares the serial key of the imports of its user, so that it never runs during an import or a merge: it waits for the import that runs, and also removes what that import stored before the rule. A deletion of records records the ranges of what it removes in its request. A block rule records no range, since it changes no stored record.
- **FR-8**: The rules page lists the rules with level, target, time range, creation date, origin (manual or created by a deletion) and the number of records blocked since creation. Rules can be removed. That number counts the records that the rule dropped, increased in the transaction of the batch that drops them: a record that two rules match counts under each of them, and once as `blocked` in the import report.
- **FR-9**: Removing a rule does not restore data. The UI explains that data will come back only with an import that contains it (for example an XML re-import), since Health Auto Export only resends recent data.
- **FR-10**: Each deletion and rule change is recorded in the [Audit log](audit-log.md) with scope and counts, never with values. Each deletion records `data.deleted`, and each rule created through `POST /api/v1/block-rules` or removed `block_rule.created` or `block_rule.removed`, in the transaction of its request. The rules that a deletion creates record no event of their own: its `data.deleted` says `"block": true`. A rule created with `deleteExisting` records `block_rule.created`, then `data.deleted` with `"block": true`.

## UX notes

- Delete actions are available contextually: on a sample row, on a workout, on a source in the sources page, on a metric in the explorer.
  - M1 has one of them, "Delete data" on a source of the sources page, `/settings/sources` ([Deduplication and source priority](data-deduplication-and-source-priority.md), UX notes): the scope of that source alone, every type and all time, with "Block from future imports" checked by default (FR-3). The others come with the pages of M2 that hold their rows.
  - Its dialog states the counts and the period of the preview (FR-2), with the years of the period in the timezone of the user, one year showing once, and a source in a merge in progress has no such action. For a source without records, the dialog says that it has no data: confirming then only creates the block rule, and cannot be done with "Block from future imports" unchecked. On `202`, the page says that the deletion runs in the background and fetches the sources again, whose sample counts fall as the job runs, since a member cannot read jobs.
- Block rules page, `/settings/block-rules`, in the account settings ([Accounts and administration](accounts-and-administration.md), UX notes): the rules of FR-8, newest first, with their target by the display name of the source and the translated name of the type, their time range in the timezone of the user, and a remove action behind a confirmation that explains FR-9. Its creation dialog asks a source, a type or both, an optional time range and whether to delete the existing data (FR-5), and translates `block_rule_exists` and the other errors from their code. More rules load from `nextCursor`.
  - A rule shows its level, its target, its time range as days, "Since" a first day, "Until" a last day, both, or "All time" for a rule without bounds, a record rule among them, its origin, its `blocked` count and its creation date. A record rule names its kind, its type or activity, the value of a quantity sample in the canonical unit of its type, its start and end in the timezone of the user, and its source. An uncurated type shows by its identifier.
  - A user without rules is told what a rule does, with a button that opens the creation dialog.
  - The creation dialog offers the sources of `GET /api/v1/sources` by display name and every type of `GET /api/v1/metrics` by name. Its days are those of the timezone of the user: `from` is the start of the first day and `to` the start of the day after the last, as in the filters of the audit log. It cannot be confirmed without a source or a type, or with a last day before the first. "Also delete the existing data" is unchecked by default and states the counts of the preview of the scope, with the years of its period, or that no data matches yet. A rule that the API created shows first in the list, and a removed rule leaves it, without fetching the list again.
- Destructive dialogs use explicit wording ("Delete 1,284 weight samples from MyFitnessPal between 2019 and 2021"), from the counts and the period of the preview.

## Data and API notes

- `block_rules` holds a row per rule:
  - the id, with `AUTOINCREMENT`, so that the id of an audit event never names a later rule, and the user, referenced with `ON DELETE CASCADE`, so that account deletion removes the rules with the user,
  - the level, the source, referencing `sources (user_id, id)` with `ON DELETE CASCADE`, and the type: those that a rule of the source, type or source and type level targets, and those of the record of a record rule,
  - the bounds of the time range, `from_at` and `to_at`, each empty when unbounded, the origin (`manual` or `deletion`), `blocked` (FR-8) and the creation time,
  - for a record rule, its natural key and the fields that its key is computed from (Deduplication and source priority FR-1), so that a merge can compute it again (Deduplication and source priority FR-3): whether it is a sample or a workout, the activity type of a workout, start, end, value, category value, uuid or external id, origin, and whether it is a pre-aggregated point,
  - an index on `(user_id, natural_key)` for the record rules of a batch, and one on `(user_id, created_at, id)` for the list.
- Endpoints, for a session only, a token answering 401 `unauthorized`: neither the `ingest` nor the `read` scope covers removing data or managing rules. The `POST` and `DELETE` ones, the preview included, carry the CSRF header and `Origin` check of every state-changing request.
  - `POST /api/v1/data/delete` takes one of two targets, and `block`, `true` by default (FR-3):
    - records, `{"sampleIds": [1042], "workoutIds": [], "block": true}`: 1 to 5,000 ids in total, an id listed twice counting once. The request removes them and creates their rules in one transaction, and answers `200` with what it removed, `{"samples": 1, "workouts": 0}`. An id that names no sample or workout of the user is skipped and counted nowhere,
    - scope, `{"sourceId": 3, "type": "body_mass", "from": "2019-01-01T00:00:00Z", "to": "2022-01-01T00:00:00Z", "block": true}`: a source, a type or both, and an optional time range. The request creates its rule and queues the job `data.delete` in one transaction, and answers `202` with the counts that the scope matched then, `{"samples": 1284, "workouts": 0}`,
    - a body with both ids and a scope, or with neither, more than 5,000 ids, a scope without source and type, or a `to` that is not after `from`, answers 422 `validation_failed`. An unknown type key, or a source of another user or that does not exist, answers 404 `not_found`. A scope whose source is in a merge in progress, as target or merged, answers 409 `merge_in_progress`, since the merge would move its records before the job runs. A body larger than 128 KiB answers 413. Nothing changes then.
  - `POST /api/v1/data/delete/preview` takes the same body, ignores `block`, changes nothing, and answers `200` with what a deletion would remove now, `{"samples": 1284, "workouts": 0, "period": {"start": "...", "end": "..."}}`, `period` being the first start and the last end of those records as RFC 3339 instants in UTC, left out when there is none, as in the import report (FR-2). It answers the errors of a deletion.
  - `GET /api/v1/block-rules` lists the rules of the user with the [pagination](../architecture.md#pagination) of list endpoints, newest first, since a deletion of a selection creates a rule per record. A rule has `id`, `level`, `source` (`id` and `displayName`) for every level but `type`, `type` (its key) for the type and source and type levels, `record` for a record rule (`kind`, `sample` or `workout`, `start`, `end`, the `type` key of a sample or the `activity` of a workout, and the `value` of a quantity sample in the canonical unit of its type), `from` and `to`, each left out when unbounded, `origin`, `blocked` and `createdAt`.
  - `POST /api/v1/block-rules` takes `{"sourceId": 3, "type": "body_mass", "from": "...", "to": "...", "deleteExisting": false}`, a source, a type or both, and answers `201` with the rule, as the list gives it, of origin `manual` (FR-5). With `deleteExisting: true`, the same transaction queues the job `data.delete` for the same scope. It is validated as a scope of `POST /api/v1/data/delete`, and a rule equal to one the user already has answers 409 `block_rule_exists`. A body larger than 4 KiB answers 413.
  - `DELETE /api/v1/block-rules/{id}` removes the rule and answers `204`, restoring nothing (FR-9). A rule of another user or that does not exist answers 404 `not_found`.
- The job `data.delete` has the user as its user, so that account deletion cancels it as any job of the user, the scope in its payload, `{"sourceId": 3, "typeId": 12, "from": "...", "to": "..."}`, a member left out when the scope has none, and the serial key `import:<user id>`. It removes the samples that the scope matches in batches of at most 1,000 per transaction, then, for a scope with a source and no type, the routes of the matching workouts in batches of at most 100 and those workouts in batches of at most 1,000, as account deletion does. Each batch updates `sample_stats` and `source_stats`, records the dirty ranges of what it removes and evaluates again the duplicate groups of the workouts it removes, as any removal does ([Ingestion pipeline](ingestion-pipeline.md) FR-8, Deduplication and source priority FR-11). Within a run, each batch of a kind starts after the last record that the previous batch removed, in the order of the index that it reads, so that a run reads the records of a source out of the time range of its scope once instead of at every batch. A batch only finds the records that remain, so that a stopped job starts again from the first record on its next run, and ends as an uninterrupted run would. A deletion of records updates the same tables, records its ranges and evaluates the duplicate groups in its one transaction.

## Edge cases

- A record rule for a pre-aggregated bucket: matches the bucket key, so a resent bucket stays blocked even if its value changes. A record rule for a sample with a uuid matches it whatever its value.
- A source rule on the target of a merge: matches the records of every alias, since they land in it (Deduplication and source priority FR-2). A merge moves the rules of the merged sources to the target, with the keys of record rules computed again (Deduplication and source priority FR-3), so that re-importing an old export after a merge keeps blocked records out.
- A type rule created while an import of that type is running: applies to the remaining batches (FR-6). When the user chose to delete existing data, the deletion job waits for the import (FR-7) and removes what it stored before the rule, so that no cleanup of its own is needed.
- Deleting the kept workout of a duplicate group: the next one becomes kept (FR-1).
- Deleting a selection twice, or a record removed meanwhile: skipped, never an error (FR-1).

## Acceptance criteria

- [ ] A deleted weigh-in does not reappear after re-importing the same export.
- [ ] A deletion with "Block from future imports" unchecked is restored by re-importing.
- [ ] Type rules prevent any new sample of that type from being stored.
- [ ] Aggregates reflect deletions, and so do sleep nights, records and energy estimates once they exist.
- [ ] A blocked record stays out when its source is merged and the export is imported again.
- [ ] A rule created during an import applies from its next batch, for a CLI import too.

## Future ideas

- Outlier detection that suggests suspicious samples for review (no automatic deletion).
- Deleting everything inserted by a given import.
