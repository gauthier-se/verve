import { http, HttpResponse } from "msw";

import type { Backup } from "@/api/generated";
import { server } from "@/test/server";

/** The path of the backups of the instance, for admins. */
export const adminBackupsPath = "/api/v1/admin/backups";

/** Builds the backup of `reason`, taken at `createdAt`, of `size` bytes. */
export function backup(
  reason: Backup["reason"],
  createdAt: string,
  size: number,
): Backup {
  const stamp = createdAt.replace(/[-:]/g, "");
  return {
    name: `verve-0.4.0-${stamp}-${reason}.tar.zst`,
    createdAt,
    reason,
    size,
  };
}

/** A manual backup, taken before a risky change. */
export const manualBackup = backup(
  "manual",
  "2026-11-11T14:03:05Z",
  219_812_345,
);

/** The last scheduled backup. */
export const scheduledBackup = backup(
  "scheduled",
  "2026-11-11T02:00:00Z",
  218_400_000,
);

/** The backup taken before the migrations of an upgrade. */
export const preMigrationBackup = backup(
  "pre-migration",
  "2026-11-10T09:30:00Z",
  1_250_000,
);

/** The backup of the database that a restore replaced. */
export const preRestoreBackup = backup(
  "pre-restore",
  "2026-11-09T18:45:00Z",
  512,
);

/** The backups of the instance, newest first, as the server lists them. */
export const backups = [
  manualBackup,
  scheduledBackup,
  preMigrationBackup,
  preRestoreBackup,
];

/** The next run of the scheduled backups. */
export const nextRun = "2026-11-12T02:00:00Z";

interface FakeAdminBackupsOptions {
  /** The next run of the scheduled backups, left out when they are off. */
  nextRun?: string;
  /** The id of the job that POST /api/v1/admin/backups answers. */
  jobId?: number;
}

/**
 * Fakes GET and POST /api/v1/admin/backups. GET answers `items`, which
 * `replace` changes, and `nextRun` when given. POST answers 202 with `jobId`.
 * Returns the number of GET requests through `listed`, and the times of the
 * POST requests through `created`.
 */
export function fakeAdminBackups(
  items: Backup[],
  { nextRun, jobId = 42 }: FakeAdminBackupsOptions = {},
) {
  let current = items;
  const state = { listed: 0, created: [] as Date[] };

  server.use(
    http.get(adminBackupsPath, () => {
      state.listed++;
      return HttpResponse.json({
        items: current,
        ...(nextRun !== undefined && { nextRun }),
      });
    }),
    http.post(adminBackupsPath, () => {
      state.created.push(new Date());
      return HttpResponse.json({ jobId }, { status: 202 });
    }),
  );

  return {
    state,
    replace: (next: Backup[]) => {
      current = next;
    },
  };
}
