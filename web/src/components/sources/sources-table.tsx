import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import type { TFunction } from "i18next";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Source } from "@/api/generated";
import { kindLabel } from "@/components/sources/labels";
import { isMerging, mergeTargets } from "@/components/sources/listed-sources";
import { SourceActions } from "@/components/sources/source-actions";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate, formatNumber } from "@/i18n/format";

/**
 * A row of the table: a source, with what the page decides about it. The
 * columns read it from the row, so that a change of the selection or of the
 * list re-renders the cells without remounting them, which keeps the focus.
 */
interface SourceRow {
  source: Source;
  /** Whether its box is checked. */
  selected: boolean;
  /** Whether its data can be deleted: not while others merge into it. */
  canDeleteData: boolean;
}

const features = tableFeatures({});
const columnHelper = createColumnHelper<typeof features, SourceRow>();

/** How long a source stays new after it was first seen, in milliseconds. */
const newForMs = 7 * 24 * 60 * 60 * 1000;

interface SourcesTableProps {
  /** The sources of the user, in the order of the rows. */
  sources: Source[];
  /** The timezone of the user, in which the dates are shown. */
  timeZone: string | null;
  /** The ids of the selected sources. */
  selected: ReadonlySet<number>;
  /** Selects or unselects the source of `id`. */
  onSelect: (id: number, selected: boolean) => void;
  /**
   * Called once the API queued the deletion of the data of `source`:
   * `removesData` tells whether it removes records, or only blocks it.
   */
  onDeleted: (source: Source, removesData: boolean) => void;
  "aria-labelledby": string;
}

/**
 * The sources of the user, in the order given: a box that selects each one,
 * what it is received as, its kind, its number of samples, when it was first
 * and last seen, and the menu of its actions. A source first seen in the 7
 * days before the page opened is marked new. A source merged into another
 * by a merge in progress says so in place of its actions, and cannot be
 * selected. The data of the target of a merge in progress cannot be
 * deleted. The table scrolls on its own when it is wider than the page.
 */
export function SourcesTable({
  sources,
  timeZone,
  selected,
  onSelect,
  onDeleted,
  "aria-labelledby": labelledBy,
}: SourcesTableProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const [now] = useState(Date.now);
  const rows = useMemo(() => {
    const targets = mergeTargets(sources);
    return sources.map((source): SourceRow => ({
      source,
      selected: selected.has(source.id),
      canDeleteData: !targets.has(source.id),
    }));
  }, [sources, selected]);

  const columns = useMemo(() => {
    const formatDay = (iso: string) =>
      formatDate(new Date(iso), lng, {
        dateStyle: "medium",
        timeZone: timeZone ?? undefined,
      });

    return columnHelper.columns([
      columnHelper.display({
        id: "select",
        header: () => (
          <span className="sr-only">{t("sources.columns.selection")}</span>
        ),
        cell: ({ row }) => {
          const { source, selected: checked } = row.original;
          if (isMerging(source)) {
            return null;
          }
          return (
            <label className="-my-2 flex size-11 cursor-pointer items-center justify-center rounded-lg has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
              <input
                type="checkbox"
                aria-label={t("sources.select", { name: source.displayName })}
                checked={checked}
                onChange={(event) => {
                  onSelect(source.id, event.target.checked);
                }}
                className="size-4 cursor-pointer accent-primary outline-none"
              />
            </label>
          );
        },
      }),
      columnHelper.accessor(({ source }) => source.displayName, {
        id: "displayName",
        header: () => t("sources.columns.source"),
        cell: ({ row }) => {
          const { source } = row.original;
          const origin = originText(t, source);
          return (
            <div className="flex min-w-40 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium break-words">
                  {source.displayName}
                </span>
                {isNew(source, now) && (
                  <Badge variant="secondary">{t("sources.new")}</Badge>
                )}
              </div>
              {origin !== undefined && (
                <span className="break-words text-muted-foreground">
                  {origin}
                </span>
              )}
            </div>
          );
        },
      }),
      columnHelper.accessor(({ source }) => source.kind, {
        id: "kind",
        header: () => t("sources.columns.kind"),
        cell: ({ getValue }) => kindLabel(t, getValue()),
      }),
      columnHelper.accessor(({ source }) => source.sampleCount, {
        id: "sampleCount",
        header: () => t("sources.columns.samples"),
        cell: ({ getValue }) => formatNumber(getValue(), lng),
      }),
      columnHelper.accessor(({ source }) => source.firstSeenAt, {
        id: "firstSeenAt",
        header: () => t("sources.columns.firstSeen"),
        cell: ({ getValue }) => formatDay(getValue()),
      }),
      columnHelper.accessor(({ source }) => source.lastSeenAt, {
        id: "lastSeenAt",
        header: () => t("sources.columns.lastSeen"),
        cell: ({ getValue }) => formatDay(getValue()),
      }),
      columnHelper.display({
        id: "actions",
        header: () => t("sources.columns.actions"),
        cell: ({ row }) => {
          const { source, canDeleteData } = row.original;
          return isMerging(source) ? (
            <span className="text-muted-foreground">
              {t("sources.merging")}
            </span>
          ) : (
            <SourceActions
              source={source}
              canDeleteData={canDeleteData}
              timeZone={timeZone}
              onDeleted={onDeleted}
            />
          );
        },
      }),
    ]);
  }, [t, lng, timeZone, now, onSelect, onDeleted]);

  const table = useTable({
    features,
    columns,
    data: rows,
    getRowId: ({ source }) => String(source.id),
  });

  return (
    <Table aria-labelledby={labelledBy}>
      <TableHeader>
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id}>
            {group.headers.map((header) => (
              <TableHead key={header.id}>
                {header.isPlaceholder ? null : (
                  <table.FlexRender header={header} />
                )}
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map((row) => (
          <TableRow key={row.id}>
            {row.getAllCells().map((cell) => (
              <TableCell key={cell.id} className="align-top">
                <table.FlexRender cell={cell} />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** Tells whether `source` was first seen in the 7 days before `now`. */
function isNew(source: Source, now: number) {
  return now - Date.parse(source.firstSeenAt) <= newForMs;
}

/**
 * What `source` is received as, beside its display name: its name and its
 * device model, each when it differs from the display name. Undefined when
 * neither does.
 */
function originText(t: TFunction, source: Source) {
  const { displayName, name, deviceModel: model } = source;
  const showName = name !== displayName;
  const showModel = model !== "" && model !== displayName;
  if (showName && showModel) {
    return t("sources.origin.nameAndModel", { name, model });
  }
  if (showName) {
    return t("sources.origin.name", { name });
  }
  if (showModel) {
    return t("sources.origin.model", { model });
  }
  return undefined;
}
