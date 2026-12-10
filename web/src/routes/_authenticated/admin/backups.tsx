import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type { Backup, Job } from "@/api/generated";
import {
  createAdminBackupMutation,
  listAdminBackupsOptions,
  listAdminJobsOptions,
} from "@/api/generated/@tanstack/react-query.gen";
import { BackupsTable } from "@/components/backups/backups-table";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/i18n/format";
import { docsLinks } from "@/lib/docs";
import { browserTimezone } from "@/lib/timezone";

/** How often the page fetches the list and the failed jobs while a backup runs. */
const runningPollMs = 5_000;

/** A manual backup that the admin asked for. */
interface Requested {
  /** The id of its job, which the failed jobs list when it fails. */
  jobId: number;
  /**
   * The time of the request, in milliseconds, down to the second, since the
   * name of an archive holds the second when its snapshot started.
   */
  since: number;
}

/** The outcome of the backup `requested`, from the lists of the server. */
function outcome(
  requested: Requested | undefined,
  backups: Backup[] | undefined,
  failedJobs: Job[] | undefined,
): { state: "idle" | "running" | "done" } | { state: "failed"; job: Job } {
  if (requested === undefined) {
    return { state: "idle" };
  }
  const made = backups?.some(
    (backup) =>
      backup.reason === "manual" &&
      Date.parse(backup.createdAt) >= requested.since,
  );
  if (made) {
    return { state: "done" };
  }
  const job = failedJobs?.find((failed) => failed.id === requested.jobId);
  return job === undefined ? { state: "running" } : { state: "failed", job };
}

export const Route = createFileRoute("/_authenticated/admin/backups")({
  component: Backups,
});

/**
 * The backups of the instance, newest first, with the next scheduled run, a
 * reminder that off-site copies are up to the admin, and a button that makes
 * a manual backup. The dates are those of the timezone of the admin.
 */
function Backups() {
  const { t, i18n } = useTranslation();
  const { user } = Route.useRouteContext();
  const headingId = useId();
  const timeZone = user.timezone ?? browserTimezone();
  const [requested, setRequested] = useState<Requested>();
  // Whether a backup runs, kept from the last render, which the queries poll on.
  const [running, setRunning] = useState(false);
  const backups = useQuery({
    ...listAdminBackupsOptions(),
    refetchInterval: running ? runningPollMs : false,
  });
  const failedJobs = useQuery({
    ...listAdminJobsOptions({ query: { status: "failed" } }),
    // The failed jobs, newest first: a backup that just failed is on the
    // first page.
    enabled: running,
    refetchInterval: running ? runningPollMs : false,
  });
  const backUp = useMutation(createAdminBackupMutation());
  const data = backups.data;
  const result = outcome(requested, data?.items, failedJobs.data?.items);
  if ((result.state === "running") !== running) {
    setRunning(result.state === "running");
  }

  const startBackup = () => {
    const since = Math.floor(Date.now() / 1000) * 1000;
    backUp.mutate(
      {},
      {
        onSuccess: ({ jobId }) => {
          setRequested({ jobId, since });
        },
      },
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 id={headingId} className="font-heading text-2xl font-semibold">
          {t("backups.title")}
        </h1>
        <p className="text-muted-foreground">{t("backups.description")}</p>
      </div>
      <OffSiteReminder />
      {backups.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(backups.error, i18n)}
        </p>
      )}
      {data && (
        <p className="text-sm">
          {data.nextRun === undefined ? (
            t("backups.scheduleOff")
          ) : (
            <>
              {t("backups.nextRun")}{" "}
              <time dateTime={data.nextRun} className="font-medium">
                {formatDate(new Date(data.nextRun), i18n.language, {
                  dateStyle: "medium",
                  timeStyle: "short",
                  timeZone,
                })}
              </time>
            </>
          )}
        </p>
      )}
      <div className="flex flex-col gap-3">
        <Button
          size="lg"
          className="min-h-11 self-start px-4"
          disabled={backUp.isPending || result.state === "running"}
          onClick={startBackup}
        >
          {t("backups.backUpNow")}
        </Button>
        {backUp.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(backUp.error, i18n)}
          </p>
        )}
        {result.state === "running" && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("backups.running")}
          </p>
        )}
        {result.state === "done" && (
          <p role="status" className="text-sm">
            {t("backups.done")}
          </p>
        )}
        {result.state === "failed" && (
          <div role="alert" className="flex flex-col text-sm text-destructive">
            <p className="break-words">
              {result.job.lastError === undefined
                ? t("backups.failedWithoutError")
                : t("backups.failed", { error: result.job.lastError })}
            </p>
            <Link
              to="/admin/jobs"
              className="inline-flex min-h-11 items-center self-start font-medium underline underline-offset-4"
            >
              {t("backups.seeFailedJobs")}
            </Link>
          </div>
        )}
      </div>
      {data &&
        (data.items.length === 0 ? (
          <p className="text-muted-foreground">{t("backups.empty")}</p>
        ) : (
          <BackupsTable
            backups={data.items}
            timeZone={timeZone}
            aria-labelledby={headingId}
          />
        ))}
    </div>
  );
}

/**
 * Reminds that off-site copies are up to the admin and that an archive holds
 * the secret key, with links to the parts of the deployment guides that show
 * how to make them.
 */
function OffSiteReminder() {
  const { t } = useTranslation();
  const linkClass =
    "inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4";

  return (
    <section
      aria-label={t("backups.offSite.title")}
      className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-4 text-sm"
    >
      <p>{t("backups.offSite.responsibility")}</p>
      <p>{t("backups.offSite.secretKey")}</p>
      <ul className="flex flex-wrap gap-x-6">
        <li>
          <a href={docsLinks.dockerOffSiteCopies} className={linkClass}>
            {t("backups.offSite.docker")}
          </a>
        </li>
        <li>
          <a href={docsLinks.binaryOffSiteCopies} className={linkClass}>
            {t("backups.offSite.binary")}
          </a>
        </li>
      </ul>
    </section>
  );
}
