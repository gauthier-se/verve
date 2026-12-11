import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type { Source } from "@/api/generated";
import { listSourcesOptions } from "@/api/generated/@tanstack/react-query.gen";
import {
  isMerging,
  sortByDisplayName,
} from "@/components/sources/listed-sources";
import { MergeSources } from "@/components/sources/merge-sources";
import { SourcesTable } from "@/components/sources/sources-table";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";

export const Route = createFileRoute("/_authenticated/settings/sources")({
  component: Sources,
});

/** How often the list is fetched again while a merge is in progress. */
const mergePollMs = 5_000;

/** A change that runs in the background once the API accepted it. */
type Notice =
  | { type: "merge" }
  | { type: "deletion" }
  /** A deletion that removes no record, and only blocks a source. */
  | { type: "block"; name: string };

/**
 * The sources of the data of the user: a table of them, where two or more
 * can be selected and merged, or where they come from while there is none.
 * The list is fetched again every 5 seconds while a merge is in progress.
 * A change that runs in the background is announced once the API accepted
 * it.
 */
function Sources() {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const { user } = Route.useRouteContext();
  const headingId = useId();
  const hintId = useId();
  // Takes the focus from the merge button, which a merge disables.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const sources = useQuery({
    ...listSourcesOptions(),
    // A member cannot read the jobs: the list tells when a merge ends.
    refetchInterval: (query) =>
      query.state.data?.items.some(isMerging) ? mergePollMs : false,
  });
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [mergeOpen, setMergeOpen] = useState(false);
  // The sources of the open merge, kept while its dialog closes.
  const [mergeCandidates, setMergeCandidates] = useState<Source[]>([]);
  // Set once a merge succeeded, which disables the merge button.
  const focusHeadingOnClose = useRef(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const sorted = useMemo(
    () => sortByDisplayName(sources.data?.items ?? [], lng),
    [sources.data, lng],
  );
  const selectedSources = sorted.filter(
    (source) => selectedIds.has(source.id) && !isMerging(source),
  );

  const select = useCallback((id: number, checked: boolean) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (checked) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }, []);

  const showDeletion = useCallback((source: Source, removesData: boolean) => {
    setNotice(
      removesData
        ? { type: "deletion" }
        : { type: "block", name: source.displayName },
    );
  }, []);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1
          ref={headingRef}
          id={headingId}
          tabIndex={-1}
          className="font-heading text-2xl font-semibold outline-none"
        >
          {t("sources.title")}
        </h1>
        <p className="text-muted-foreground">{t("sources.description")}</p>
      </div>
      <p role="status" className="empty:hidden">
        {notice?.type === "merge" && t("sources.merge.started")}
        {notice?.type === "deletion" && t("sources.delete.started")}
        {notice?.type === "block" &&
          t("sources.delete.blocked", { name: notice.name })}
      </p>
      {sources.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(sources.error, i18n)}
        </p>
      )}
      {sources.data &&
        (sources.data.items.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col items-start gap-2">
              <Button
                variant="outline"
                size="lg"
                className="min-h-11"
                disabled={selectedSources.length < 2}
                aria-describedby={hintId}
                onClick={() => {
                  focusHeadingOnClose.current = false;
                  setMergeCandidates(selectedSources);
                  setMergeOpen(true);
                }}
              >
                {t("sources.merge.action")}
              </Button>
              <p id={hintId} className="text-sm text-muted-foreground">
                {t("sources.merge.hint")}
              </p>
            </div>
            <SourcesTable
              sources={sorted}
              timeZone={user.timezone}
              selected={selectedIds}
              onSelect={select}
              onDeleted={showDeletion}
              aria-labelledby={headingId}
            />
          </div>
        ))}
      <Dialog open={mergeOpen} onOpenChange={setMergeOpen}>
        <DialogContent
          className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-md"
          onCloseAutoFocus={(event) => {
            if (focusHeadingOnClose.current) {
              event.preventDefault();
              headingRef.current?.focus();
            }
          }}
        >
          <MergeSources
            sources={mergeCandidates}
            onDone={() => {
              focusHeadingOnClose.current = true;
              setMergeOpen(false);
              setSelectedIds(new Set());
              setNotice({ type: "merge" });
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * Where the sources come from, in place of the table while the user has
 * none, with a link to the imports page.
 */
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
          {t("sources.empty.title")}
        </h2>
        <p className="text-muted-foreground">
          {t("sources.empty.description")}
        </p>
      </div>
      <Button asChild variant="outline" size="lg" className="min-h-11">
        <Link to="/imports">{t("sources.empty.imports")}</Link>
      </Button>
    </section>
  );
}
