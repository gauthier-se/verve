import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import type { TFunction } from "i18next";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { AdminUser } from "@/api/generated";
import { roleLabel } from "@/components/account/labels";
import { UserActions } from "@/components/admin/user-actions";
import { isOrigin, originLabel, origins } from "@/components/imports/labels";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatBytes, formatDate, formatNumber } from "@/i18n/format";

const features = tableFeatures({});
const columnHelper = createColumnHelper<typeof features, AdminUser>();

interface UsersTableProps {
  users: AdminUser[];
  /** The timezone of the admin, in which the dates are shown. */
  timeZone: string | null;
  /** The id of the admin of the session, whose own row says so to actions. */
  currentUserId: number;
  "aria-labelledby": string;
}

/**
 * The users of the instance, in the order given, with their metadata only:
 * username, email, role, status, creation date, last login, number of
 * samples, approximate storage, active tokens and the last import of each
 * origin, then the menu of the actions on their account. The table scrolls on
 * its own when it is wider than the page.
 */
export function UsersTable({
  users,
  timeZone,
  currentUserId,
  "aria-labelledby": labelledBy,
}: UsersTableProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;

  const columns = useMemo(() => {
    const never = t("users.never");
    const zone = timeZone ?? undefined;
    const formatDay = (iso: string) =>
      formatDate(new Date(iso), lng, { dateStyle: "medium", timeZone: zone });
    const formatTime = (iso: string) =>
      formatDate(new Date(iso), lng, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: zone,
      });

    return columnHelper.columns([
      columnHelper.accessor("username", {
        header: () => t("users.columns.username"),
        cell: ({ getValue }) => (
          <span className="font-medium">{getValue()}</span>
        ),
      }),
      columnHelper.accessor("email", {
        header: () => t("users.columns.email"),
        cell: ({ getValue }) => getValue() ?? t("users.noEmail"),
      }),
      columnHelper.accessor("role", {
        header: () => t("users.columns.role"),
        cell: ({ getValue }) => roleLabel(t, getValue()),
      }),
      columnHelper.accessor("status", {
        header: () => t("users.columns.status"),
        cell: ({ getValue }) => {
          const status = getValue();
          return (
            <Badge variant={statusVariants[status]}>
              {statusLabel(t, status)}
            </Badge>
          );
        },
      }),
      columnHelper.accessor("createdAt", {
        header: () => t("users.columns.created"),
        cell: ({ getValue }) => formatDay(getValue()),
      }),
      columnHelper.accessor("lastLoginAt", {
        header: () => t("users.columns.lastLogin"),
        cell: ({ getValue }) => {
          const lastLoginAt = getValue();
          return lastLoginAt === undefined ? never : formatTime(lastLoginAt);
        },
      }),
      columnHelper.accessor("samples", {
        header: () => t("users.columns.samples"),
        cell: ({ getValue }) => formatNumber(getValue(), lng),
      }),
      columnHelper.accessor("storageBytes", {
        header: () => t("users.columns.storage"),
        cell: ({ getValue }) =>
          t("users.approximateStorage", {
            size: formatBytes(getValue(), lng),
          }),
      }),
      columnHelper.accessor("activeTokens", {
        header: () => t("users.columns.activeTokens"),
        cell: ({ getValue }) => formatNumber(getValue(), lng),
      }),
      columnHelper.accessor("lastIngestions", {
        header: () => t("users.columns.lastImports"),
        cell: ({ getValue }) => {
          const ingestions = sortedIngestions(getValue());
          if (ingestions.length === 0) {
            return never;
          }
          return (
            <ul className="flex flex-col gap-1">
              {ingestions.map(([origin, at]) => (
                <li key={origin}>
                  {t("users.lastImport", {
                    origin: isOrigin(origin) ? originLabel(t, origin) : origin,
                    date: formatTime(at),
                  })}
                </li>
              ))}
            </ul>
          );
        },
      }),
      columnHelper.display({
        id: "actions",
        header: () => t("users.columns.actions"),
        cell: ({ row }) => (
          <UserActions
            user={row.original}
            current={row.original.id === currentUserId}
          />
        ),
      }),
    ]);
  }, [t, lng, timeZone, currentUserId]);

  const table = useTable({
    features,
    columns,
    data: users,
    getRowId: (user) => String(user.id),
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

/** The badge of each status, which marks the accounts that cannot log in. */
const statusVariants = {
  active: "secondary",
  disabled: "outline",
  deleting: "destructive",
} as const satisfies Record<AdminUser["status"], string>;

/** The name of the status of an account. */
function statusLabel(t: TFunction, status: AdminUser["status"]) {
  switch (status) {
    case "active":
      return t("users.statuses.active");
    case "disabled":
      return t("users.statuses.disabled");
    case "deleting":
      return t("users.statuses.deleting");
  }
}

/**
 * The last imports of a user by origin, in the order of `origins`, then the
 * origins of a newer server, which keep their name.
 */
function sortedIngestions(ingestions: AdminUser["lastIngestions"]) {
  const rank = (origin: string) => {
    const index = (origins as string[]).indexOf(origin);
    return index === -1 ? origins.length : index;
  };
  return Object.entries(ingestions).sort(([a], [b]) => rank(a) - rank(b));
}
