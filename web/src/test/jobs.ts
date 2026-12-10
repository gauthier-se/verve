import { http, HttpResponse } from "msw";

import type { Job } from "@/api/generated";
import { problemResponse } from "@/test/problem";
import { server } from "@/test/server";

/** The path of the jobs of the instance, for admins. */
export const adminJobsPath = "/api/v1/admin/jobs";

/** Builds a failed job of `kind`, created at `createdAt`, ended at `finishedAt`. */
function failedJob(
  id: number,
  kind: string,
  createdAt: string,
  finishedAt: string,
  fields: Partial<Job> = {},
): Job {
  return {
    id,
    kind,
    status: "failed",
    attempts: 1,
    createdAt,
    finishedAt,
    ...fields,
  };
}

/** A scheduled backup that failed on its single attempt. */
export const failedBackup = failedJob(
  5,
  "backup.run",
  "2026-11-10T02:00:00Z",
  "2026-11-10T02:00:04Z",
  { lastError: "write archive: no space left on device" },
);

/** An import of an Apple Health export that failed after three attempts. */
export const failedXmlImport = failedJob(
  4,
  "import.xml",
  "2026-11-09T17:00:00Z",
  "2026-11-09T17:20:30Z",
  { attempts: 3, lastError: "parse export: unexpected EOF" },
);

/**
 * A recompute of the aggregates that an older binary failed, since it did not
 * know the kind, as after a restore.
 */
export const failedRecompute = failedJob(
  3,
  "aggregate.recompute",
  "2026-11-08T07:00:00Z",
  "2026-11-08T07:00:00Z",
  { lastError: "unknown job kind" },
);

/** A job of a kind that a newer server registers. */
export const failedUnknownKind = failedJob(
  2,
  "reports.send",
  "2026-11-07T12:00:00Z",
  "2026-11-07T12:05:00Z",
  { attempts: 5, lastError: "handler panicked" },
);

/** A job that ended without an error, such as one cancelled by a claim. */
export const failedWithoutError = failedJob(
  1,
  "cleanup.inbox",
  "2026-11-06T03:00:00Z",
  "2026-11-06T03:00:01Z",
  { attempts: 0 },
);

/** The failed jobs of the instance, newest first, as the server lists them. */
export const failedJobs = [
  failedBackup,
  failedXmlImport,
  failedRecompute,
  failedUnknownKind,
  failedWithoutError,
];

interface FakeAdminJobsOptions {
  /** The number of jobs of a page. */
  pageSize?: number;
}

/**
 * Fakes GET /api/v1/admin/jobs with `jobs`, newest first, as the server lists
 * them. It keeps the jobs of the status of the request, answering 422 without
 * one, as the server does, and pages through them by `pageSize`, with the
 * index of the next one as its cursor, answering 422 to another cursor.
 * Returns the query of each request it receives, as an object of its
 * parameters.
 */
export function fakeAdminJobs(
  jobs: Job[],
  { pageSize = 50 }: FakeAdminJobsOptions = {},
) {
  const queries: Record<string, string>[] = [];

  server.use(
    http.get(adminJobsPath, ({ request }) => {
      const query = new URL(request.url).searchParams;
      queries.push(Object.fromEntries(query));
      const status = query.get("status");
      const cursor = query.get("cursor");
      if (status === null || (cursor !== null && !/^\d+$/.test(cursor))) {
        return problemResponse({
          title: "Unprocessable Entity",
          status: 422,
          code: "validation_failed",
        });
      }
      const matching = jobs.filter((job) => job.status === status);
      const start = Number(cursor ?? 0);
      const next = start + pageSize;
      return HttpResponse.json({
        items: matching.slice(start, next),
        ...(next < matching.length && { nextCursor: String(next) }),
      });
    }),
  );

  return { queries };
}
