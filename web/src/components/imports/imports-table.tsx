import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import type { TFunction } from "i18next";
import { ChevronRight } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { ImportSummary } from "@/api/generated";
import {
  groupImports,
  type ImportEntry,
  type ImportGroup,
} from "@/components/imports/group-imports";
import { ImportDrawer } from "@/components/imports/import-drawer";
import {
  counterLabel,
  type counterNames,
  formatImportDate,
  originLabel,
  statusLabel,
} from "@/components/imports/labels";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDuration, formatNumber } from "@/i18n/format";

/** The counters that the table shows, the others being in the drawer. */
const tableCounters = [
  "received",
  "inserted",
  "updated",
  "duplicates",
  "invalid",
] as const satisfies readonly (typeof counterNames)[number][];

const features = tableFeatures({});

/** A row of the table: an import, or the requests of one run folded together. */
type TableRowData =
  | { kind: "import"; id: string; summary: ImportSummary; nested: boolean }
  | { kind: "group"; id: string; group: ImportGroup; expanded: boolean };

const columnHelper = createColumnHelper<typeof features, TableRowData>();

/** The total counters of a row, whichever it is. */
function totalOf(row: TableRowData) {
  return row.kind === "group" ? row.group.total : row.summary.report.total;
}

interface ImportsTableProps {
  imports: ImportSummary[];
  /** The timezone of the user, in which the dates are shown. */
  timeZone: string | null;
  "aria-labelledby": string;
}

/**
 * The imports of the user, in the order given, with their origin, client,
 * creation date, duration, status and main counters, and an action that
 * opens the drawer of each. The table scrolls on its own when it is wider
 * than the page.
 */
export function ImportsTable({
  imports,
  timeZone,
  "aria-labelledby": labelledBy,
}: ImportsTableProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;

  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggle = useCallback((key: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });
  }, []);
  const rows = useMemo(
    () => tableRows(groupImports(imports), expanded),
    [imports, expanded],
  );

  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.display({
          id: "origin",
          header: () => t("imports.columns.origin"),
          cell: ({ row }) => (
            <Origin row={row.original} t={t} onToggle={toggle} />
          ),
        }),
        columnHelper.display({
          id: "client",
          header: () => t("imports.columns.client"),
          cell: ({ row }) => <Client row={row.original} t={t} />,
        }),
        columnHelper.accessor(
          (row) =>
            row.kind === "group" ? row.group.createdAt : row.summary.createdAt,
          {
            id: "createdAt",
            header: () => t("imports.columns.date"),
            cell: ({ getValue }) => formatImportDate(getValue(), lng, timeZone),
          },
        ),
        columnHelper.display({
          id: "duration",
          header: () => t("imports.columns.duration"),
          cell: ({ row }) =>
            row.original.kind === "group"
              ? null
              : durationLabel(row.original.summary, t, lng),
        }),
        columnHelper.accessor(
          (row) =>
            row.kind === "group" ? row.group.status : row.summary.status,
          {
            id: "status",
            header: () => t("imports.columns.status"),
            cell: ({ getValue }) => (
              <Badge
                variant={getValue() === "failed" ? "destructive" : "outline"}
              >
                {statusLabel(t, getValue())}
              </Badge>
            ),
          },
        ),
        ...tableCounters.map((counter) =>
          columnHelper.accessor((row) => totalOf(row)[counter], {
            id: counter,
            header: () => counterLabel(t, counter),
            cell: ({ getValue }) => (
              <span className="tabular-nums">
                {formatNumber(getValue(), lng)}
              </span>
            ),
          }),
        ),
        columnHelper.display({
          id: "actions",
          header: () => t("imports.columns.actions"),
          cell: ({ row }) =>
            row.original.kind === "import" ? (
              <ImportDrawer
                summary={row.original.summary}
                timeZone={timeZone}
              />
            ) : null,
        }),
      ]),
    [t, lng, timeZone, toggle],
  );

  const table = useTable({
    features,
    columns,
    data: rows,
    getRowId: (row) => row.id,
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
              <TableCell key={cell.id}>
                <table.FlexRender cell={cell} />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** The rows of the entries, with the imports of the expanded groups below. */
function tableRows(
  entries: ImportEntry[],
  expanded: ReadonlySet<string>,
): TableRowData[] {
  return entries.flatMap((entry): TableRowData[] => {
    if (entry.kind === "single") {
      return [
        {
          kind: "import",
          id: entry.key,
          summary: entry.summary,
          nested: false,
        },
      ];
    }
    const open = expanded.has(entry.key);
    return [
      { kind: "group", id: entry.key, group: entry, expanded: open },
      ...(open
        ? entry.imports.map((summary): TableRowData => ({
            kind: "import",
            id: String(summary.id),
            summary,
            nested: true,
          }))
        : []),
    ];
  });
}

/**
 * The origin of an import, preceded for a group by the control that expands
 * it, which states whether it is.
 */
function Origin({
  row,
  t,
  onToggle,
}: {
  row: TableRowData;
  t: TFunction;
  onToggle: (key: string) => void;
}) {
  if (row.kind === "import") {
    return (
      <span className={row.nested ? "pl-8" : undefined}>
        {originLabel(t, row.summary.origin)}
      </span>
    );
  }
  return (
    <span className="flex items-center gap-2">
      <Button
        variant="ghost"
        size="icon"
        className="size-11"
        aria-expanded={row.expanded}
        aria-label={t("imports.group.toggle", {
          count: row.group.imports.length,
          automation:
            row.group.automationName ?? originLabel(t, row.group.origin),
        })}
        onClick={() => {
          onToggle(row.group.key);
        }}
      >
        <ChevronRight
          aria-hidden="true"
          className={row.expanded ? "rotate-90" : undefined}
        />
      </Button>
      {originLabel(t, row.group.origin)}
    </span>
  );
}

/**
 * The client that sent the data, by its name and version, or the automation
 * of a Health Auto Export import, and the token it used, or none when the
 * import has neither. A group shows its automation and its requests.
 */
function Client({ row, t }: { row: TableRowData; t: TFunction }) {
  if (row.kind === "group") {
    return (
      <span className="flex flex-col">
        {row.group.automationName !== undefined && (
          <span>{row.group.automationName}</span>
        )}
        <span className="text-xs text-muted-foreground">
          {t("imports.group.requests", { count: row.group.imports.length })}
        </span>
      </span>
    );
  }
  const { summary } = row;
  const automation =
    summary.origin === "hae" ? summary.client?.automationName : undefined;
  const name = automation ?? summary.client?.name;
  const version =
    automation === undefined ? summary.client?.version : undefined;
  if (name === undefined && summary.tokenName === undefined) {
    return t("imports.noClient");
  }
  return (
    <span className="flex flex-col">
      {name !== undefined && (
        <span>{version === undefined ? name : `${name} ${version}`}</span>
      )}
      {summary.tokenName !== undefined && (
        <span className="text-xs text-muted-foreground">
          {t("imports.token", { name: summary.tokenName })}
        </span>
      )}
    </span>
  );
}

/**
 * How long an import ran, from its first run to its end, or what keeps it
 * from having a duration yet.
 */
function durationLabel(summary: ImportSummary, t: TFunction, lng: string) {
  if (summary.startedAt === undefined) {
    return t("imports.notStarted");
  }
  if (summary.finishedAt === undefined) {
    return t("imports.inProgress");
  }
  const seconds =
    (Date.parse(summary.finishedAt) - Date.parse(summary.startedAt)) / 1000;
  return formatDuration(seconds, lng);
}
