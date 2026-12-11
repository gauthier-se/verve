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

const features = tableFeatures({});
const columnHelper = createColumnHelper<typeof features, Source>();

/** How long a source stays new after it was first seen, in milliseconds. */
const newForMs = 7 * 24 * 60 * 60 * 1000;

interface SourcesTableProps {
  /** The sources of the user, in any order. */
  sources: Source[];
  /** The timezone of the user, in which the dates are shown. */
  timeZone: string | null;
  "aria-labelledby": string;
}

/**
 * The sources of the user, by display name: what each one is received as,
 * its kind, its number of samples, when it was first and last seen, and the
 * menu of its actions. A source first seen in the 7 days before the page
 * opened is marked new. The table scrolls on its own when it is wider than
 * the page.
 */
export function SourcesTable({
  sources,
  timeZone,
  "aria-labelledby": labelledBy,
}: SourcesTableProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const [now] = useState(Date.now);

  const sorted = useMemo(() => {
    const collator = new Intl.Collator(lng);
    return sources.toSorted(
      (a, b) => collator.compare(a.displayName, b.displayName) || a.id - b.id,
    );
  }, [sources, lng]);

  const columns = useMemo(() => {
    const formatDay = (iso: string) =>
      formatDate(new Date(iso), lng, {
        dateStyle: "medium",
        timeZone: timeZone ?? undefined,
      });

    return columnHelper.columns([
      columnHelper.accessor("displayName", {
        header: () => t("sources.columns.source"),
        cell: ({ row }) => {
          const source = row.original;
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
      columnHelper.accessor("kind", {
        header: () => t("sources.columns.kind"),
        cell: ({ getValue }) => kindLabel(t, getValue()),
      }),
      columnHelper.accessor("sampleCount", {
        header: () => t("sources.columns.samples"),
        cell: ({ getValue }) => formatNumber(getValue(), lng),
      }),
      columnHelper.accessor("firstSeenAt", {
        header: () => t("sources.columns.firstSeen"),
        cell: ({ getValue }) => formatDay(getValue()),
      }),
      columnHelper.accessor("lastSeenAt", {
        header: () => t("sources.columns.lastSeen"),
        cell: ({ getValue }) => formatDay(getValue()),
      }),
      columnHelper.display({
        id: "actions",
        header: () => t("sources.columns.actions"),
        cell: ({ row }) => <SourceActions source={row.original} />,
      }),
    ]);
  }, [t, lng, timeZone, now]);

  const table = useTable({
    features,
    columns,
    data: sorted,
    getRowId: (source) => String(source.id),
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
