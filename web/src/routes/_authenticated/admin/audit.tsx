import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import { listAdminAuditEventsInfiniteOptions } from "@/api/generated/@tanstack/react-query.gen";
import { AdminAuditTable } from "@/components/audit/admin-audit-table";
import { AuditFilters } from "@/components/audit/audit-filters";
import {
  auditQuery,
  hasFilters,
  validateAuditSearch,
} from "@/components/audit/audit-search";
import { Button } from "@/components/ui/button";
import { browserTimezone } from "@/lib/timezone";

export const Route = createFileRoute("/_authenticated/admin/audit")({
  validateSearch: validateAuditSearch,
  component: AuditLog,
});

/**
 * Every audit event of the instance, newest first, that matches the filters
 * of the search params, in a table whose next pages load on demand. The days
 * of the period are those of the timezone of the admin.
 */
function AuditLog() {
  const { t, i18n } = useTranslation();
  const { user } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const headingId = useId();
  const timeZone = user.timezone ?? browserTimezone();
  const events = useInfiniteQuery({
    ...listAdminAuditEventsInfiniteOptions({
      query: auditQuery(search, timeZone),
    }),
    // The first page, without a cursor.
    initialPageParam: {},
    getNextPageParam: (page) => page.nextCursor,
  });
  const items = events.data?.pages.flatMap((page) => page.items);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 id={headingId} className="font-heading text-2xl font-semibold">
          {t("auditLog.title")}
        </h1>
        <p className="text-muted-foreground">{t("auditLog.description")}</p>
      </div>
      <AuditFilters
        search={search}
        onChange={(filters) => {
          void navigate({ search: filters });
        }}
      />
      {events.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(events.error, i18n)}
        </p>
      )}
      {items &&
        (items.length === 0 ? (
          <p className="text-muted-foreground">
            {hasFilters(search) ? t("auditLog.noMatch") : t("auditLog.empty")}
          </p>
        ) : (
          <AdminAuditTable
            events={items}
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
          {t("auditLog.more")}
        </Button>
      )}
    </div>
  );
}
