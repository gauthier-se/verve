import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type MouseEvent, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import {
  listBlockRulesInfiniteOptions,
  listMetricsOptions,
} from "@/api/generated/@tanstack/react-query.gen";
import { BlockRulesTable } from "@/components/block-rules/block-rules-table";
import { CreateBlockRule } from "@/components/block-rules/create-block-rule";
import { metricsByKey } from "@/components/block-rules/rule-texts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { browserTimezone } from "@/lib/timezone";

export const Route = createFileRoute("/_authenticated/settings/block-rules")({
  component: BlockRules,
});

/**
 * The block rules of the user, newest first, whose next pages load on
 * demand, or what a rule does while there is none, and the dialog that
 * creates one. The rules show once the metric types, which name their
 * types, have loaded too. The days of a new rule are those of the timezone
 * of the user.
 */
function BlockRules() {
  const { t, i18n } = useTranslation();
  const { user } = Route.useRouteContext();
  const headingId = useId();
  // Takes the focus from the remove action of a rule once it is removed, and
  // from the button that opened the creation once it leaves the page.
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
  const [createOpen, setCreateOpen] = useState(false);
  // The button that opened the creation, which takes the focus back.
  const createTrigger = useRef<HTMLElement | null>(null);
  const items = rules.data?.pages.flatMap((page) => page.items);
  const error = rules.error ?? metricsQuery.error;
  const ready = items !== undefined && metrics !== undefined;
  // Removing every loaded rule leaves the next pages to load.
  const empty = ready && items.length === 0 && !rules.hasNextPage;

  const openCreation = (event: MouseEvent<HTMLButtonElement>) => {
    createTrigger.current = event.currentTarget;
    setCreateOpen(true);
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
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
        {ready && !empty && (
          <Button size="lg" className="min-h-11 px-4" onClick={openCreation}>
            {t("blockRules.create.action")}
          </Button>
        )}
      </div>
      {error !== null && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(error, i18n)}
        </p>
      )}
      {empty && <EmptyState onCreate={openCreation} />}
      {ready && items.length > 0 && (
        <BlockRulesTable
          rules={items}
          metrics={metrics}
          timeZone={user.timezone}
          focusAfterRemoval={headingRef}
          aria-labelledby={headingId}
        />
      )}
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
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent
          className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-md"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const trigger = createTrigger.current;
            (trigger?.isConnected ? trigger : headingRef.current)?.focus();
          }}
        >
          {metricsQuery.data && (
            <CreateBlockRule
              metrics={metricsQuery.data.items}
              timeZone={user.timezone ?? browserTimezone()}
              onDone={() => {
                setCreateOpen(false);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

interface EmptyStateProps {
  /** Opens the creation of a rule. */
  onCreate: (event: MouseEvent<HTMLButtonElement>) => void;
}

/**
 * What a rule does, in place of the table while the user has none, with a
 * button that creates one.
 */
function EmptyState({ onCreate }: EmptyStateProps) {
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
      <Button
        variant="outline"
        size="lg"
        className="min-h-11"
        onClick={onCreate}
      >
        {t("blockRules.create.action")}
      </Button>
    </section>
  );
}
