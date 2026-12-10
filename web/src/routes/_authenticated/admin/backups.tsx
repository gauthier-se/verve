import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import { listAdminBackupsOptions } from "@/api/generated/@tanstack/react-query.gen";
import { BackupsTable } from "@/components/backups/backups-table";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/i18n/format";
import { docsLinks } from "@/lib/docs";
import { browserTimezone } from "@/lib/timezone";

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
  const backups = useQuery(listAdminBackupsOptions());
  const data = backups.data;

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
      <Button size="lg" className="min-h-11 self-start px-4">
        {t("backups.backUpNow")}
      </Button>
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
