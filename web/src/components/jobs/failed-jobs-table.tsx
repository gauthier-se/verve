import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { Job } from "@/api/generated";
import { jobKindLabel } from "@/components/jobs/job-kinds";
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
const columnHelper = createColumnHelper<typeof features, Job>();

interface FailedJobsTableProps {
  jobs: Job[];
  /**
   * The timezone of the admin, or of the browser while they have none, in
   * which the times are shown.
   */
  timeZone: string;
  "aria-labelledby": string;
}

/**
 * The failed jobs of the instance, in the order given, each with its kind,
 * its attempts, its creation and end times, and its last error as is, since
 * job errors are not translated. The table scrolls on its own when it is
 * wider than the page, and a long error wraps, even without spaces.
 */
export function FailedJobsTable({
  jobs,
  timeZone,
  "aria-labelledby": labelledBy,
}: FailedJobsTableProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;

  const columns = useMemo(() => {
    const renderTime = (iso: string) => (
      <time dateTime={iso} className="whitespace-nowrap">
        {formatDate(new Date(iso), lng, {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone,
        })}
      </time>
    );

    return columnHelper.columns([
      columnHelper.accessor("kind", {
        header: () => t("failedJobs.columns.kind"),
        cell: ({ getValue }) => (
          <span className="font-medium">{jobKindLabel(t, getValue())}</span>
        ),
      }),
      columnHelper.accessor("attempts", {
        header: () => t("failedJobs.columns.attempts"),
        cell: ({ getValue }) => getValue().toLocaleString(lng),
      }),
      columnHelper.accessor("createdAt", {
        header: () => t("failedJobs.columns.createdAt"),
        cell: ({ getValue }) => renderTime(getValue()),
      }),
      columnHelper.accessor("finishedAt", {
        header: () => t("failedJobs.columns.finishedAt"),
        cell: ({ getValue }) => renderTime(getValue()),
      }),
      columnHelper.accessor("lastError", {
        header: () => t("failedJobs.columns.lastError"),
        cell: ({ getValue }) => {
          const lastError = getValue();
          return (
            lastError !== undefined && (
              <code className="block max-w-md min-w-48 font-mono text-xs break-words whitespace-pre-wrap">
                {lastError}
              </code>
            )
          );
        },
      }),
    ]);
  }, [t, lng, timeZone]);

  const table = useTable({
    features,
    columns,
    data: jobs,
    getRowId: (job) => String(job.id),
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
