import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { type RefObject, useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { HaeAutomation } from "@/api/generated";
import { ForgetAutomationDialog } from "@/components/health-auto-export/forget-automation-dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate } from "@/i18n/format";

const features = tableFeatures({});
const columnHelper = createColumnHelper<typeof features, HaeAutomation>();

interface AutomationsTableProps {
  automations: HaeAutomation[];
  /** The timezone of the user, in which the times are shown. */
  timeZone: string | null;
  /** Takes the focus once an automation is forgotten, with its row. */
  focusAfterForget: RefObject<HTMLElement | null>;
  "aria-labelledby": string;
}

/**
 * The Health Auto Export automations of the user, in the order given, with
 * their name, last request, last data and a forget action. An automation
 * whose requests had no name is unnamed, and one that never brought data
 * says so. The table scrolls on its own when it is wider than the page.
 */
export function AutomationsTable({
  automations,
  timeZone,
  focusAfterForget,
  "aria-labelledby": labelledBy,
}: AutomationsTableProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;

  const columns = useMemo(() => {
    const formatTime = (time: string) =>
      formatDate(new Date(time), lng, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: timeZone ?? undefined,
      });
    const nameOf = (automation: HaeAutomation) =>
      automation.name === ""
        ? t("healthAutoExport.unnamed")
        : automation.name;

    return columnHelper.columns([
      columnHelper.display({
        id: "name",
        header: () => t("healthAutoExport.columns.automation"),
        cell: ({ row }) => (
          <span className="font-medium break-words">
            {nameOf(row.original)}
          </span>
        ),
      }),
      columnHelper.accessor("lastRequestAt", {
        header: () => t("healthAutoExport.columns.lastRequest"),
        cell: ({ getValue }) => formatTime(getValue()),
      }),
      columnHelper.accessor("lastDataAt", {
        header: () => t("healthAutoExport.columns.lastData"),
        cell: ({ getValue }) => {
          const lastDataAt = getValue();
          return lastDataAt === undefined ? (
            <span className="text-muted-foreground">
              {t("healthAutoExport.noData")}
            </span>
          ) : (
            formatTime(lastDataAt)
          );
        },
      }),
      columnHelper.display({
        id: "actions",
        header: () => t("healthAutoExport.columns.actions"),
        cell: ({ row }) => (
          <ForgetAutomationDialog
            id={row.original.id}
            name={nameOf(row.original)}
            focusAfterForget={focusAfterForget}
          />
        ),
      }),
    ]);
  }, [t, lng, timeZone, focusAfterForget]);

  const table = useTable({
    features,
    columns,
    data: automations,
    getRowId: (automation) => automation.id,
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
