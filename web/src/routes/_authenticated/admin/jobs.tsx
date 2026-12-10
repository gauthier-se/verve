import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import { listAdminJobsInfiniteOptions } from "@/api/generated/@tanstack/react-query.gen";
import { FailedJobsTable } from "@/components/jobs/failed-jobs-table";
import { Button } from "@/components/ui/button";
import { browserTimezone } from "@/lib/timezone";

export const Route = createFileRoute("/_authenticated/admin/jobs")({
  component: FailedJobs,
});

/**
 * The failed jobs of the instance, newest first by the time they ended, in a
 * table whose next pages load on demand. The times are those of the timezone
 * of the admin.
 */
function FailedJobs() {
  const { t, i18n } = useTranslation();
  const { user } = Route.useRouteContext();
  const headingId = useId();
  const timeZone = user.timezone ?? browserTimezone();
  const query = { status: "failed" } as const;
  const jobs = useInfiniteQuery({
    ...listAdminJobsInfiniteOptions({ query }),
    // The first page, without a cursor. The status is required, so the page
    // param of each page carries it.
    initialPageParam: { query },
    getNextPageParam: (page) => page.nextCursor,
  });
  const items = jobs.data?.pages.flatMap((page) => page.items);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 id={headingId} className="font-heading text-2xl font-semibold">
          {t("failedJobs.title")}
        </h1>
        <p className="text-muted-foreground">{t("failedJobs.description")}</p>
      </div>
      {jobs.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(jobs.error, i18n)}
        </p>
      )}
      {items &&
        (items.length === 0 ? (
          <p className="text-muted-foreground">{t("failedJobs.empty")}</p>
        ) : (
          <FailedJobsTable
            jobs={items}
            timeZone={timeZone}
            aria-labelledby={headingId}
          />
        ))}
      {jobs.hasNextPage && (
        <Button
          variant="outline"
          size="lg"
          className="min-h-11 self-center"
          disabled={jobs.isFetchingNextPage}
          onClick={() => {
            void jobs.fetchNextPage();
          }}
        >
          {t("failedJobs.more")}
        </Button>
      )}
    </div>
  );
}
