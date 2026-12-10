# Job worker

- **Status:** Planned
- **Milestone:** M1
- **Related:** [Ingestion pipeline](ingestion-pipeline.md), [Apple Health XML import](ingestion-xml-import.md), [Storage and aggregates](data-storage-and-aggregates.md), [Backups](backups.md), [Accounts and administration](accounts-and-administration.md), [ADR 0001](../decisions/0001-sqlite-behind-storage-interface.md)

## Summary

Background work runs inside the single binary, on a persistent `jobs` table: imports, aggregate recomputation, backups, account deletion and cleanups. Jobs survive restarts and crashes, and no external broker is needed. Features bring their own job kinds, this feature defines how they run.

## User stories

- As an operator, I want background work to survive a restart or a crash.
- As a user, I want my imports to run one at a time, in arrival order.
- As an admin, I want to see which jobs failed and why.

## Scope

### In scope

- Persistent queue, leases, retries, cancellation, graceful shutdown.
- Serial keys, across the server and CLI processes.
- Recurring jobs.
- Failed jobs available to admins.

### Out of scope

- External brokers, and several servers on one database.
- Job kinds: each feature specifies its own.
- Priorities between jobs.

## Functional requirements

- **FR-1**: A job has a kind, a JSON payload, a status (`queued`, `running`, `completed`, `failed`, `cancelled`), an attempt counter, a claim counter, a lost lease counter, a cancellation request, a `run_at` time, a lease (`locked_until`), an optional user id, an optional serial key, its last error and its creation and completion times.
- **FR-2**: Enqueuing a job is a database write. It can take part in the transaction of the data it follows, so that committed data never misses its job.
- **FR-3**: The server runs a small worker pool (2 workers by default). A worker claims the oldest due job atomically, setting it to `running` with a lease. Workers wake up at once on a job enqueued by the same process, and otherwise poll every few seconds, so that a job enqueued by a CLI process is picked up too.
- **FR-4**: The lease lasts 60 seconds and is renewed by a heartbeat while the job runs. A job whose lease has expired is due again, without counting as a failed attempt: this is how a crash is recovered. Handlers must therefore be idempotent or resumable. A handler that lost its job to another claim has its context cancelled at once, so that the job does not run twice. A heartbeat that fails for another reason, for example behind the write lock of a CLI command, is logged and tried again at the next beat, and the handler is cancelled only once the lease has run out. A job that lost its lease 5 times is marked `failed` with the error `abandoned after 5 lost leases` instead of being claimed again, so that a job that kills the process, for example out of memory, cannot loop forever.
- **FR-5**: A job that returns an error is retried with exponential backoff, from 30 seconds up to 1 hour, up to the maximum number of attempts of its kind (5 by default), then marked `failed`. A handler can report a permanent error, such as a corrupted file, which fails the job at once.
- **FR-6**: Jobs that share a serial key run one at a time, oldest first. A job waiting for a retry does not hold its key: a newer job of the key can run before it. Imports use one key per user, which makes it the per-user import lock of [Ingestion pipeline](ingestion-pipeline.md) FR-4. The key is checked in the database when a job is claimed, so it holds across processes. A queued job also waits for a running job of its key whose lease has expired, which is claimed first, because its process can still renew the lease until then.
- **FR-7**: A CLI command that runs a job in-process, such as `verve import xml`, waits while its serial key is held, and checks again every second. As for a claim, the key is held by a running job, even one whose lease has expired, and by a due queued job, which comes first in arrival order. The command then creates and claims its job atomically, with the records that its payload names, such as the import of `verve import xml`. A command stopped while it waits leaves neither the job nor these records behind. It renews the lease like a worker, but its run is final, because the command reports its end: a failed attempt fails the job at once, without a retry, and a command stopped while its job runs cancels the job, its handler seeing a cancellation, as for a cancelled job (FR-9). If the process dies, the lease expires and the server resumes the job.
- **FR-8**: Recurring jobs are declared in code with a cron expression of five fields or an interval, and their next run is stored in the database. A cron expression is read in the local time of the process, and cannot name a time zone. Only the server schedules them, since it holds the data directory lock. A run missed during downtime happens once after startup, however many were missed, and the next run is computed from now. A recurring job seen for the first time gets a next run, and does not run at startup. A run that comes while the last job of the recurring job is still queued or running is skipped, and logged. A recurring job disabled by its configuration is not enqueued, and its next run is removed.
- **FR-9**: Cancelling a queued job takes effect at once. Cancelling a running job cancels its context within one heartbeat, and the handler stops at the next batch boundary. The job then ends `cancelled` and is not retried, whatever the handler returns. A run that completes or fails for good before a heartbeat reports the cancellation keeps that result. A cancellation that no handler can confirm, because the job went back to `queued` or its process died, takes effect at the next claim.
- **FR-10**: On shutdown, workers stop claiming jobs and cancel the running handlers. An interrupted job returns to `queued` without counting as a failed attempt. A handler that ignores its context is given up on after 10 seconds, and its lease recovers the job. The writes that end the stopped jobs run once the handlers have stopped, under one deadline of 1 second in total, so that a CLI command holding the write lock cannot stall the shutdown. A job that misses the deadline stays `running` until its lease expires, which counts as a lost lease.
- **FR-11**: The worker starts after migrations are applied, and stops before the database closes.
- **FR-12**: Admins can list failed jobs with their kind, attempts, times and last error. Payloads are never exposed. Job errors, like logs, never contain health values or secrets. A job keeps at most 1,000 characters of its last error.
- **FR-13**: Each job writes one structured log line when a run ends, with its kind, id, status and duration, never its payload. The status is the one the job ended with, or for a run that did not end it: `retrying`, `interrupted`, `lease_lost` or `result_lost`. After `result_lost` the job stays as it is, and its lease recovers a job still `running`. A job abandoned after 5 lost leases (FR-4) is logged by the worker whose claim abandons it, as a warning with the status `failed` and the error `abandoned after 5 lost leases`, and without a duration: none of its runs ended in a process that could time it.
- **FR-14**: Finished jobs are purged by a recurring job: completed and cancelled after 7 days, failed after 30 days.

## UX notes

- Failed jobs page for admins, `/admin/jobs` ([Accounts and administration](accounts-and-administration.md), UX notes): the jobs of `GET /api/v1/admin/jobs?status=failed`, newest first, with their kind, their attempts, their creation and end times in the timezone of the admin, and their last error. The kind is translated when the web app knows it, such as `backup.run` as "Scheduled backup", and shown as is otherwise. The last error is shown as is, since job errors are not translated, and wraps even without spaces. More jobs load from `nextCursor`, and an instance without failed jobs reads that no job failed. On a phone, the table scrolls sideways on its own while the page does not. M1 has no retry action: a failed job is followed by the next run of its feature, such as the next scheduled backup or a new import.
- Users follow their imports through the import history, not through jobs.

## Data and API notes

- Tables: `jobs`, `job_schedules`.
- Endpoint: `GET /api/v1/admin/jobs`, for admins only (403 `forbidden` for a member, 401 `unauthorized` without a session), paginated as described in [Architecture](../architecture.md#pagination) (FR-12). Its required `status` is `failed`, `completed` or `cancelled`: queued and running jobs have no end to sort them by, and answer 422 `validation_failed`. Jobs come newest first by the time they ended, then by id, so that a job that fails while an admin follows the pages is newer than the first page instead of being missed.
- A job has `id`, `kind`, `status`, `attempts`, `lastError` (left out when it never failed), `createdAt` and `finishedAt`, and never its payload.
- Handlers are registered per kind in `internal/app`. Tests drive the worker with the fake clock. Once its context is done, a handler calls `jobs.Cancelled` to know why. It reports true when the job was cancelled and ends `cancelled`, so that the handler ends its own records, such as an import, as cancelled. It reports false after a shutdown or a lost lease, when the job runs again. A handler also knows from `LastAttempt` that a failure of its run fails the job for good, the attempts of its kind run out or the run being final, so that it ends its own records then too. A job that a claim ends without a handler, abandoned after its lost leases (FR-4) or cancelled without a handler to confirm it (FR-9), ends the records of its kind through the function that the kind sets with `jobs.OnEndedByClaim`, which receives the status of the job and runs in the transaction of the claim, so that the records end with their job. An error of that function rolls the claim back, and the next claim tries again.
- A CLI command runs its job with `Worker.RunInProcess`, on a worker that it never starts with `Run`, so that it schedules nothing. `Worker.RunInProcessWith` takes a function that writes the records of the job and returns it, in the transaction that creates and claims the job.
- Features enqueue through the worker, on the store or on the repositories of a `WithTx`, which wakes up a worker once the job is committed.

## Edge cases

- Lease expired while the handler is still alive, for example after a long pause of the process: the failed heartbeat cancels the handler before another worker finishes the job.
- Job kind unknown to the running binary, for example after restoring an older version: the job is marked `failed` at once with the error `unknown job kind`.
- Payload that does not decode into the type of its kind: the job is marked `failed` at once with the error `malformed job payload`, which does not quote the payload.
- Handler that panics: the worker survives, logs the panic and records a failed attempt with the error `handler panicked`, so the job is retried like any other. The logs carry the type of the panic value and the stack, never the value, which can hold anything.
- CLI and server writing at the same time: each process has its own writer connection, and `busy_timeout` makes them wait for each other.
- CLI command while the server is stopped: a job that holds its serial key, queued or left running by a process that died, only runs or recovers once the server runs, so the command waits until then.
- Worker pool busy with a long import: serial keys are per user, so another worker stays available for other jobs.
- Daylight saving change: a cron time in the hour skipped in spring does not run that day, and one in the hour repeated in autumn runs twice. An interval is real time, so a daily interval moves by one hour on the clock.
- Cron expression or interval changed: the stored next run still comes first, and the new one applies from then on.

## Acceptance criteria

- [ ] A job enqueued before a crash runs after the restart.
- [ ] A job whose process died is picked up after its lease expires.
- [ ] Two jobs with the same serial key never run at the same time, including when one of them runs in a CLI process.
- [ ] A job that keeps failing ends as `failed` with its error visible to admins.
- [ ] A recurring job missed during downtime runs once after startup.

## Future ideas

- Priorities, so that a large import never delays a small recomputation.
