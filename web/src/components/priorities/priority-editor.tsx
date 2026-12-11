import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, type Ref, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type { Metric, MetricPriorities, MetricSource } from "@/api/generated";
import {
  getMetricSourcesQueryKey,
  setMetricSourcesMutation,
} from "@/api/generated/@tanstack/react-query.gen";
import { Choice } from "@/components/form/choice";
import { isDiscrete } from "@/components/priorities/metric-types";
import {
  moveSource,
  requestBody,
  samePriorities,
  type Section,
} from "@/components/priorities/priority-lists";
import { SortableList } from "@/components/priorities/sortable-list";
import { kindLabel } from "@/components/sources/labels";
import { Button } from "@/components/ui/button";

interface PriorityEditorProps {
  metric: Metric;
  /** The name of the type, as the page shows it. */
  typeName: string;
  /** The priorities of the type, as the API answered them. */
  priorities: MetricPriorities;
}

const itemClassName =
  "flex min-h-14 items-center gap-3 rounded-lg border bg-card px-3 py-2";

/**
 * The priorities of the sources of a type, which the user changes: the
 * sources in order, which move by drag and drop or with the keyboard, the
 * ignored ones, and the combine mode of a discrete type. A source moved to
 * or from the ignored ones gives the focus to the button that moves it back.
 *
 * The page marks the changes as unsaved until the user saves them, with one
 * PUT of the whole list, or undoes them. A failed save keeps them, with its
 * error until the next change. Once saved, the page says that the type is
 * being recomputed.
 */
export function PriorityEditor({
  metric,
  typeName,
  priorities,
}: PriorityEditorProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const orderHeadingId = useId();
  const ignoredHeadingId = useId();
  // Takes the focus from the buttons that saving and undoing disable.
  const orderHeadingRef = useRef<HTMLHeadingElement>(null);
  // The priorities as the user changed them, null while they changed nothing.
  const [edits, setEdits] = useState<MetricPriorities | null>(null);
  const [saved, setSaved] = useState(false);
  // The source whose button takes the focus once it is shown.
  const focusSourceId = useRef<number | null>(null);
  const path = { type: metric.key };
  const save = useMutation({
    ...setMetricSourcesMutation(),
    onSuccess: (answered) => {
      queryClient.setQueryData(getMetricSourcesQueryKey({ path }), answered);
      setEdits(null);
      setSaved(true);
      orderHeadingRef.current?.focus();
    },
  });

  const shownPriorities = edits ?? priorities;
  const changed = edits !== null && !samePriorities(edits, priorities);

  /** Applies `update` to the priorities shown. */
  const edit = (update: (shown: MetricPriorities) => MetricPriorities) => {
    setSaved(false);
    // The error of a save no longer describes the changes shown.
    save.reset();
    setEdits((previous) => update(previous ?? priorities));
  };

  /** The content of an item of `source`, which moves it to `to`. */
  const sourceItem = (source: MetricSource, to: Section) => {
    const name = source.displayName;
    const action =
      to === "ignored"
        ? {
            text: t("sourcePriorities.order.ignore"),
            label: t("sourcePriorities.order.ignoreSource", { name }),
          }
        : {
            text: t("sourcePriorities.ignored.restore"),
            label: t("sourcePriorities.ignored.restoreSource", { name }),
          };
    return (
      <>
        <SourceLabel source={source} />
        <Button
          ref={(node) => {
            if (node !== null && focusSourceId.current === source.id) {
              focusSourceId.current = null;
              node.focus();
            }
          }}
          variant="outline"
          size="lg"
          className="min-h-11"
          aria-label={action.label}
          onClick={() => {
            focusSourceId.current = source.id;
            edit((shown) => moveSource(shown, source.id, to));
          }}
        >
          {action.text}
        </Button>
      </>
    );
  };

  return (
    <div className="flex flex-col gap-8">
      <PrioritySection
        headingId={orderHeadingId}
        headingRef={orderHeadingRef}
        title={t("sourcePriorities.order.title")}
        description={t("sourcePriorities.order.description")}
        empty={
          shownPriorities.order.length === 0 &&
          t("sourcePriorities.order.empty")
        }
      >
        <SortableList
          aria-labelledby={orderHeadingId}
          className="flex flex-col gap-2"
          itemClassName={itemClassName}
          items={shownPriorities.order}
          itemName={(source) => source.displayName}
          onReorder={(order) => {
            edit((shown) => ({ ...shown, order }));
          }}
          renderItem={(source) => sourceItem(source, "ignored")}
        />
      </PrioritySection>
      <PrioritySection
        headingId={ignoredHeadingId}
        title={t("sourcePriorities.ignored.title")}
        description={t("sourcePriorities.ignored.description")}
        empty={
          shownPriorities.ignored.length === 0 &&
          t("sourcePriorities.ignored.empty")
        }
      >
        <ul aria-labelledby={ignoredHeadingId} className="flex flex-col gap-2">
          {shownPriorities.ignored.map((source) => (
            <li key={source.id} className={itemClassName}>
              {sourceItem(source, "order")}
            </li>
          ))}
        </ul>
      </PrioritySection>
      {isDiscrete(metric) && (
        <Choice
          type="checkbox"
          name="combine"
          label={t("sourcePriorities.combine.label")}
          description={t("sourcePriorities.combine.description")}
          checked={shownPriorities.combine}
          onChange={(combine) => {
            edit((shown) => ({ ...shown, combine }));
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
              save.mutate({ path, body: requestBody(shownPriorities) });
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
              setEdits(null);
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

interface PrioritySectionProps {
  headingId: string;
  headingRef?: Ref<HTMLHeadingElement>;
  title: string;
  description: string;
  /** The text shown in place of the list while it is empty, else false. */
  empty: string | false;
  /** The list of the section. */
  children: ReactNode;
}

/**
 * A section of the editor: its heading, which can take the focus, what it
 * holds, and its list, or the text of an empty list.
 */
function PrioritySection({
  headingId,
  headingRef,
  title,
  description,
  empty,
  children,
}: PrioritySectionProps) {
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2
          ref={headingRef}
          id={headingId}
          tabIndex={-1}
          className="font-heading text-lg font-medium outline-none"
        >
          {title}
        </h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {empty === false ? (
        children
      ) : (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
    </section>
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
