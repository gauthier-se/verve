import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import type { TFunction } from "i18next";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { AuditEvent, AuditUser } from "@/api/generated";
import { describeAuditEventType } from "@/components/audit/event-types";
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
const columnHelper = createColumnHelper<typeof features, AuditEvent>();

interface AdminAuditTableProps {
  events: AuditEvent[];
  /**
   * The timezone of the admin, or of the browser while they have none, in
   * which the times are shown.
   */
  timeZone: string;
  "aria-labelledby": string;
}

/**
 * The audit events of the instance, in the order given, each with its time,
 * the icon of its category and its type, its actor, its subject, its client
 * IP, and its count and last occurrence when it is aggregated. The table
 * scrolls on its own when it is wider than the page.
 */
export function AdminAuditTable({
  events,
  timeZone,
  "aria-labelledby": labelledBy,
}: AdminAuditTableProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;

  const columns = useMemo(() => {
    const formatTime = (iso: string) =>
      formatDate(new Date(iso), lng, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone,
      });

    return columnHelper.columns([
      columnHelper.accessor("occurredAt", {
        header: () => t("auditLog.columns.time"),
        cell: ({ getValue }) => (
          <time dateTime={getValue()} className="whitespace-nowrap">
            {formatTime(getValue())}
          </time>
        ),
      }),
      columnHelper.accessor("type", {
        header: () => t("auditLog.columns.type"),
        cell: ({ getValue }) => {
          const { categoryLabel, Icon, label } = describeAuditEventType(
            t,
            getValue(),
          );
          return (
            <span className="flex items-center gap-2">
              <Icon
                role="img"
                aria-label={categoryLabel}
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span className="font-medium">{label}</span>
            </span>
          );
        },
      }),
      columnHelper.display({
        id: "actor",
        header: () => t("auditLog.columns.actor"),
        cell: ({ row: { original: event } }) => actorLabel(t, event),
      }),
      columnHelper.display({
        id: "subject",
        header: () => t("auditLog.columns.subject"),
        cell: ({ row: { original: event } }) =>
          event.subject && userName(t, event.subject),
      }),
      columnHelper.accessor("clientIp", {
        header: () => t("auditLog.columns.clientIp"),
        cell: ({ getValue }) => {
          const clientIp = getValue();
          return (
            clientIp !== undefined && (
              <code className="font-mono">{clientIp}</code>
            )
          );
        },
      }),
      columnHelper.display({
        id: "occurrences",
        header: () => t("auditLog.columns.occurrences"),
        cell: ({ row: { original: event } }) =>
          event.count > 1 &&
          t("auditLog.aggregated", {
            count: event.count,
            date: formatTime(event.lastAt),
          }),
      }),
    ]);
  }, [t, lng, timeZone]);

  const table = useTable({
    features,
    columns,
    data: events,
    getRowId: (event) => String(event.id),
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

/** The username of `user`, or that they were deleted. */
function userName(t: TFunction, user: AuditUser) {
  return user.deleted || user.username === undefined
    ? t("auditLog.deletedUser")
    : user.username;
}

/**
 * Who acted: a user, or the system for an event without actor, except when
 * that event comes from an unknown sender, such as a failed login, which
 * names no actor.
 */
function actorLabel(t: TFunction, event: AuditEvent) {
  if (event.actor !== undefined) {
    return userName(t, event.actor);
  }
  return describeAuditEventType(t, event.type).unknownSender
    ? undefined
    : t("auditLog.system");
}
