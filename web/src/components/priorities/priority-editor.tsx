import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type { MetricPriorities, MetricSource } from "@/api/generated";
import {
  getMetricSourcesQueryKey,
  setMetricSourcesMutation,
} from "@/api/generated/@tanstack/react-query.gen";
import { Choice } from "@/components/form/choice";
import {
  type Draft,
  ignoreSource,
  requestBody,
  restoreSource,
  samePriorities,
} from "@/components/priorities/draft";
import { SortableList } from "@/components/priorities/sortable-list";
import { kindLabel } from "@/components/sources/labels";
import { Button } from "@/components/ui/button";

interface PriorityEditorProps {
  /** The key of the type. */
  type: string;
  /** The name of the type, as the page shows it. */
  typeName: string;
  /** The priorities of the type, as the API answered them. */
  priorities: MetricPriorities;
  /** Whether the type is discrete, whose sources can be combined. */
  discrete: boolean;
}

const itemClassName =
  "flex min-h-14 items-center gap-3 rounded-lg border bg-card px-3 py-2";

const sectionHeadingClassName = "font-heading text-lg font-medium";

/**
 * The priorities of the sources of a type, which the user changes: the
 * sources in order, which move by drag and drop or with the keyboard, the
 * ignored ones, and the combine mode of a discrete type. A source moved to
 * or from the ignored ones gives the focus to the button that moves it back.
 *
 * The page marks the changes as unsaved until the user saves them, with one
 * PUT of the whole list, or undoes them. A failed save keeps them, with its
 * error. Once saved, the page says that the type is being recomputed.
 */
export function PriorityEditor({
  type,
  typeName,
  priorities,
  discrete,
}: PriorityEditorProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const orderHeadingId = useId();
  const ignoredHeadingId = useId();
  // Takes the focus from the buttons that saving and undoing disable.
  const orderHeadingRef = useRef<HTMLHeadingElement>(null);
  // The changes of the user, null while they have none.
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState(false);
  // The source whose button takes the focus once it is shown.
  const focusSourceId = useRef<number | null>(null);
  const save = useMutation({
    ...setMetricSourcesMutation(),
    onSuccess: (answered) => {
      queryClient.setQueryData(
        getMetricSourcesQueryKey({ path: { type } }),
        answered,
      );
      setDraft(null);
      setSaved(true);
      orderHeadingRef.current?.focus();
    },
  });

  const shown = draft ?? priorities;
  const changed = draft !== null && !samePriorities(draft, priorities);

  /** Applies `update` to the priorities shown. */
  const change = (update: (current: Draft) => Draft) => {
    setSaved(false);
    // The error of a save no longer describes the changes shown.
    save.reset();
    setDraft((previous) => update(previous ?? priorities));
  };

  /** Focuses the button of `source` once it moved. */
  const focusOnMount = (source: MetricSource) => (node: HTMLElement | null) => {
    if (node !== null && focusSourceId.current === source.id) {
      focusSourceId.current = null;
      node.focus();
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby={orderHeadingId} className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2
            ref={orderHeadingRef}
            id={orderHeadingId}
            tabIndex={-1}
            className={`${sectionHeadingClassName} outline-none`}
          >
            {t("sourcePriorities.order.title")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("sourcePriorities.order.description")}
          </p>
        </div>
        {shown.order.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("sourcePriorities.order.empty")}
          </p>
        ) : (
          <SortableList
            aria-labelledby={orderHeadingId}
            className="flex flex-col gap-2"
            itemClassName={itemClassName}
            items={shown.order}
            itemName={(source) => source.displayName}
            onReorder={(order) => {
              change((current) => ({ ...current, order }));
            }}
            renderItem={(source) => (
              <>
                <SourceLabel source={source} />
                <Button
                  ref={focusOnMount(source)}
                  variant="outline"
                  size="lg"
                  className="min-h-11"
                  aria-label={t("sourcePriorities.order.ignoreSource", {
                    name: source.displayName,
                  })}
                  onClick={() => {
                    focusSourceId.current = source.id;
                    change((current) => ignoreSource(current, source.id));
                  }}
                >
                  {t("sourcePriorities.order.ignore")}
                </Button>
              </>
            )}
          />
        )}
      </section>
      <section
        aria-labelledby={ignoredHeadingId}
        className="flex flex-col gap-3"
      >
        <div className="flex flex-col gap-1">
          <h2 id={ignoredHeadingId} className={sectionHeadingClassName}>
            {t("sourcePriorities.ignored.title")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("sourcePriorities.ignored.description")}
          </p>
        </div>
        {shown.ignored.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("sourcePriorities.ignored.empty")}
          </p>
        ) : (
          <ul
            aria-labelledby={ignoredHeadingId}
            className="flex flex-col gap-2"
          >
            {shown.ignored.map((source) => (
              <li key={source.id} className={itemClassName}>
                <SourceLabel source={source} />
                <Button
                  ref={focusOnMount(source)}
                  variant="outline"
                  size="lg"
                  className="min-h-11"
                  aria-label={t("sourcePriorities.ignored.restoreSource", {
                    name: source.displayName,
                  })}
                  onClick={() => {
                    focusSourceId.current = source.id;
                    change((current) => restoreSource(current, source.id));
                  }}
                >
                  {t("sourcePriorities.ignored.restore")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {discrete && (
        <Choice
          type="checkbox"
          name="combine"
          label={t("sourcePriorities.combine.label")}
          description={t("sourcePriorities.combine.description")}
          checked={shown.combine}
          onChange={(combine) => {
            change((current) => ({ ...current, combine }));
          }}
        />
      )}
      <div className="flex flex-col gap-3">
        {save.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(save.error, i18n)}
          </p>
        )}
        <p role="status" className="text-sm empty:hidden">
          {changed && t("sourcePriorities.unsaved")}
          {!changed && saved && t("sourcePriorities.saved", { name: typeName })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="lg"
            className="min-h-11"
            disabled={!changed || save.isPending}
            onClick={() => {
              if (draft !== null) {
                save.mutate({ path: { type }, body: requestBody(draft) });
              }
            }}
          >
            {t("sourcePriorities.save")}
          </Button>
          <Button
            variant="outline"
            size="lg"
            className="min-h-11"
            disabled={!changed || save.isPending}
            onClick={() => {
              setDraft(null);
              save.reset();
              orderHeadingRef.current?.focus();
            }}
          >
            {t("sourcePriorities.undo")}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** The display name of a source and its translated kind. */
function SourceLabel({ source }: { source: MetricSource }) {
  const { t } = useTranslation();
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate font-medium">{source.displayName}</span>
      <span className="text-sm text-muted-foreground">
        {kindLabel(t, source.kind)}
      </span>
    </span>
  );
}
