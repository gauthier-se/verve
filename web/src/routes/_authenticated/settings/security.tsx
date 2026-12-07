import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import { listAccountAuditEventsInfiniteOptions } from "@/api/generated/@tanstack/react-query.gen";
import { AccountAuditList } from "@/components/audit/account-audit-list";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/settings/security")({
  component: SecurityActivity,
});

/**
 * The audit events of the user of the session, newest first, whose next
 * pages load on demand, or that there is none.
 */
function SecurityActivity() {
  const { t, i18n } = useTranslation();
  const { user } = Route.useRouteContext();
  const headingId = useId();
  const events = useInfiniteQuery({
    ...listAccountAuditEventsInfiniteOptions(),
    // The first page, without a cursor.
    initialPageParam: {},
    getNextPageParam: (page) => page.nextCursor,
  });
  const items = events.data?.pages.flatMap((page) => page.items);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 id={headingId} className="font-heading text-2xl font-semibold">
          {t("securityActivity.title")}
        </h1>
        <p className="text-muted-foreground">
          {t("securityActivity.description")}
        </p>
      </div>
      {events.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(events.error, i18n)}
        </p>
      )}
      {items &&
        (items.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6 text-muted-foreground">
            {t("securityActivity.empty")}
          </p>
        ) : (
          <AccountAuditList
            events={items}
            userId={user.id}
            timeZone={user.timezone}
            aria-labelledby={headingId}
          />
        ))}
      {events.hasNextPage && (
        <Button
          variant="outline"
          size="lg"
          className="min-h-11 self-center"
          disabled={events.isFetchingNextPage}
          onClick={() => {
            void events.fetchNextPage();
          }}
        >
          {t("securityActivity.more")}
        </Button>
      )}
    </div>
  );
}
