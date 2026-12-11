import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useId, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import {
  listBlockRulesInfiniteOptions,
  listMetricsOptions,
} from "@/api/generated/@tanstack/react-query.gen";
import { BlockRulesTable } from "@/components/block-rules/block-rules-table";
import { metricsByKey } from "@/components/block-rules/rule-texts";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/settings/block-rules")({
  component: BlockRules,
});

/**
 * The block rules of the user, newest first, whose next pages load on
 * demand, or what a rule does while there is none. The rules show once the
 * metric types, which name their types, have loaded too.
 */
function BlockRules() {
  const { t, i18n } = useTranslation();
  const { user } = Route.useRouteContext();
  const headingId = useId();
  // Takes the focus from the remove action of a rule once it is removed.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const rules = useInfiniteQuery({
    ...listBlockRulesInfiniteOptions(),
    // The first page, without a cursor.
    initialPageParam: {},
    getNextPageParam: (page) => page.nextCursor,
  });
  const metricsQuery = useQuery(listMetricsOptions());
  const metrics = useMemo(
    () => metricsQuery.data && metricsByKey(metricsQuery.data.items),
    [metricsQuery.data],
  );
  const items = rules.data?.pages.flatMap((page) => page.items);
  const error = rules.error ?? metricsQuery.error;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1
          ref={headingRef}
          id={headingId}
          tabIndex={-1}
          className="font-heading text-2xl font-semibold outline-none"
        >
          {t("blockRules.title")}
        </h1>
        <p className="text-muted-foreground">{t("blockRules.description")}</p>
      </div>
      {error !== null && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(error, i18n)}
        </p>
      )}
      {items &&
        metrics &&
        (items.length === 0 ? (
          <EmptyState />
        ) : (
          <BlockRulesTable
            rules={items}
            metrics={metrics}
            timeZone={user.timezone}
            focusAfterRemoval={headingRef}
            aria-labelledby={headingId}
          />
        ))}
      {metrics && rules.hasNextPage && (
        <Button
          variant="outline"
          size="lg"
          className="min-h-11 self-center"
          disabled={rules.isFetchingNextPage}
          onClick={() => {
            void rules.fetchNextPage();
          }}
        >
          {t("blockRules.more")}
        </Button>
      )}
    </div>
  );
}

/** What a rule does, in place of the table while the user has none. */
function EmptyState() {
  const { t } = useTranslation();
  const headingId = useId();

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col items-start gap-4 rounded-xl border border-dashed p-6"
    >
      <div className="flex flex-col gap-2">
        <h2 id={headingId} className="font-heading text-lg font-medium">
          {t("blockRules.empty.title")}
        </h2>
        <p className="text-muted-foreground">
          {t("blockRules.empty.description")}
        </p>
      </div>
      <Button variant="outline" size="lg" className="min-h-11">
        {t("blockRules.create.action")}
      </Button>
    </section>
  );
}
