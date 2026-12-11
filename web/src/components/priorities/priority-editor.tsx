import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { MetricPriorities, MetricSource } from "@/api/generated";
import { Choice } from "@/components/form/choice";
import {
  type Draft,
  ignoreSource,
  restoreSource,
} from "@/components/priorities/draft";
import { SortableList } from "@/components/priorities/sortable-list";
import { kindLabel } from "@/components/sources/labels";
import { Button } from "@/components/ui/button";

interface PriorityEditorProps {
  /** The priorities of the type, as the API answered them. */
  priorities: MetricPriorities;
  /** Whether the type is discrete, whose sources can be combined. */
  discrete: boolean;
}

/**
 * The priorities of the sources of a type, which the user changes: the
 * sources in order, which move by drag and drop or with the keyboard, the
 * ignored ones, and the combine mode of a discrete type. A source moved to or from the ignored ones gives the focus to the
 * button that moves it back.
 */
export function PriorityEditor({ priorities, discrete }: PriorityEditorProps) {
  const { t } = useTranslation();
  const orderHeadingId = useId();
  const ignoredHeadingId = useId();
  const [draft, setDraft] = useState<Draft>(priorities);
  // The source whose button takes the focus once it is shown.
  const focusSourceId = useRef<number | null>(null);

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
          <h2 id={orderHeadingId} className="font-heading text-lg font-medium">
            {t("sourcePriorities.order.title")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("sourcePriorities.order.description")}
          </p>
        </div>
        {draft.order.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("sourcePriorities.order.empty")}
          </p>
        ) : (
          <SortableList
            aria-labelledby={orderHeadingId}
            className="flex flex-col gap-2"
            itemClassName={itemClassName}
            items={draft.order}
            itemName={(source) => source.displayName}
            onReorder={(order) => {
              setDraft((previous) => ({ ...previous, order }));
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
                    setDraft((previous) => ignoreSource(previous, source.id));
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
          <h2
            id={ignoredHeadingId}
            className="font-heading text-lg font-medium"
          >
            {t("sourcePriorities.ignored.title")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("sourcePriorities.ignored.description")}
          </p>
        </div>
        {draft.ignored.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("sourcePriorities.ignored.empty")}
          </p>
        ) : (
          <ul
            aria-labelledby={ignoredHeadingId}
            className="flex flex-col gap-2"
          >
            {draft.ignored.map((source) => (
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
                    setDraft((previous) => restoreSource(previous, source.id));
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
          checked={draft.combine}
          onChange={(combine) => {
            setDraft((previous) => ({ ...previous, combine }));
          }}
        />
      )}
    </div>
  );
}

const itemClassName =
  "flex min-h-14 items-center gap-3 rounded-lg border bg-card px-3 py-2";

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
