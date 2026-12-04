import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { type RefObject, useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { Session } from "@/api/generated";
import { RevokeSessionDialog } from "@/components/sessions/revoke-session-dialog";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate } from "@/i18n/format";
import { cn } from "@/lib/utils";

const features = tableFeatures({});
const columnHelper = createColumnHelper<typeof features, Session>();

interface SessionsTableProps {
  sessions: Session[];
  /** The timezone of the user, in which the last activity is shown. */
  timeZone: string | null;
  /** Takes the focus once a session is revoked, with its row. */
  focusAfterRevoke: RefObject<HTMLElement | null>;
  "aria-labelledby": string;
}

/**
 * The sessions of the user, in the order given, with their browser, device,
 * login method, client IP, last activity and a revoke action. A field that
 * the API leaves out is unknown. The row of the current session is
 * highlighted and says so in text. The table scrolls on its own when it is
 * wider than the page.
 */
export function SessionsTable({
  sessions,
  timeZone,
  focusAfterRevoke,
  "aria-labelledby": labelledBy,
}: SessionsTableProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;

  const columns = useMemo(() => {
    const unknown = t("sessions.unknown");
    const methods: Record<Session["method"], string> = {
      password: t("sessions.methods.password"),
    };

    return columnHelper.columns([
      columnHelper.accessor("browser", {
        header: () => t("sessions.columns.browser"),
        cell: ({ getValue, row }) => (
          <span className="flex items-center gap-2">
            <span className="font-medium">{getValue() ?? unknown}</span>
            {row.original.current && (
              <Badge variant="secondary">{t("sessions.current")}</Badge>
            )}
          </span>
        ),
      }),
      columnHelper.accessor("device", {
        header: () => t("sessions.columns.device"),
        cell: ({ getValue }) => getValue() ?? unknown,
      }),
      columnHelper.accessor("method", {
        header: () => t("sessions.columns.method"),
        cell: ({ getValue }) => methods[getValue()],
      }),
      columnHelper.accessor("clientIp", {
        header: () => t("sessions.columns.clientIp"),
        cell: ({ getValue }) => {
          const clientIp = getValue();
          return clientIp === undefined ? (
            t("sessions.unknownClientIp")
          ) : (
            <code className="font-mono">{clientIp}</code>
          );
        },
      }),
      columnHelper.accessor("lastSeenAt", {
        header: () => t("sessions.columns.lastActivity"),
        cell: ({ getValue }) =>
          formatDate(new Date(getValue()), lng, {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone: timeZone ?? undefined,
          }),
      }),
      columnHelper.display({
        id: "actions",
        header: () => t("sessions.columns.actions"),
        cell: ({ row }) => (
          <RevokeSessionDialog
            session={row.original}
            focusAfterRevoke={focusAfterRevoke}
          />
        ),
      }),
    ]);
  }, [t, lng, timeZone, focusAfterRevoke]);

  const table = useTable({
    features,
    columns,
    data: sessions,
    getRowId: (session) => session.id,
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
          <TableRow
            key={row.id}
            className={cn(row.original.current && "bg-muted hover:bg-muted")}
          >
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
