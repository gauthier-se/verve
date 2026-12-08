import { useInfiniteQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type { AdminUser } from "@/api/generated";
import { listAdminUsersInfiniteOptions } from "@/api/generated/@tanstack/react-query.gen";
import {
  type AuditSearch,
  hasFilters,
  withFilter,
} from "@/components/audit/audit-search";
import { groupAuditEventTypes } from "@/components/audit/event-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from "@/components/ui/native-select";

interface AuditFiltersProps {
  /** The filters of the search params of the page. */
  search: AuditSearch;
  /** Called with the filters once the admin changes one, or clears them. */
  onChange: (search: AuditSearch) => void;
}

/**
 * The filters of the audit log: a type, an actor, a subject and a period of
 * days, then a button that clears them while any is set.
 */
export function AuditFilters({ search, onChange }: AuditFiltersProps) {
  const { t, i18n } = useTranslation();
  const { users, status, error } = useAllUsers();

  return (
    <div
      role="search"
      aria-label={t("auditLog.filters.label")}
      className="flex flex-col gap-4"
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <TypeFilter
          value={search.type}
          onChange={(type) => {
            onChange(withFilter(search, "type", type));
          }}
        />
        <UserFilter
          label={t("auditLog.filters.actor")}
          value={search.actor}
          users={users}
          status={status}
          onChange={(actor) => {
            onChange(withFilter(search, "actor", actor));
          }}
        />
        <UserFilter
          label={t("auditLog.filters.subject")}
          value={search.subject}
          users={users}
          status={status}
          onChange={(subject) => {
            onChange(withFilter(search, "subject", subject));
          }}
        />
        <PeriodFilter
          from={search.from}
          to={search.to}
          onChange={(from, to) => {
            onChange(withFilter(withFilter(search, "from", from), "to", to));
          }}
        />
      </div>
      {error !== null && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(error, i18n)}
        </p>
      )}
      {hasFilters(search) && (
        <Button
          variant="outline"
          size="lg"
          className="min-h-11 self-start"
          onClick={() => {
            onChange({});
          }}
        >
          {t("auditLog.filters.clear")}
        </Button>
      )}
    </div>
  );
}

/** Whether the users of the instance are loading, all loaded, or failed to. */
type UsersStatus = "loading" | "complete" | "failed";

/**
 * Every user of the instance, by username, loading their pages one after the
 * other: a household has few users. `status` tells once the last page has
 * loaded, or once a page failed to, with its `error`.
 */
function useAllUsers() {
  const {
    data,
    error,
    isSuccess,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  } = useInfiniteQuery({
    ...listAdminUsersInfiniteOptions(),
    // The first page, without a cursor.
    initialPageParam: {},
    getNextPageParam: (page) => page.nextCursor,
  });

  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isFetchNextPageError) {
      void fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  const users = useMemo(
    () =>
      (data?.pages.flatMap((page) => page.items) ?? []).sort((a, b) =>
        a.username.localeCompare(b.username),
      ),
    [data],
  );
  let status: UsersStatus = "loading";
  if (error !== null) {
    status = "failed";
  } else if (isSuccess && !hasNextPage) {
    status = "complete";
  }
  return { users, status, error };
}

/**
 * The size of the selects of the filters: as wide as their column, touch
 * targets, and in a font large enough that phones do not zoom on focus.
 */
const selectClassName =
  "w-full min-w-0 [&>select]:h-11 [&>select]:text-base md:[&>select]:text-sm";

interface TypeFilterProps {
  value: string | undefined;
  onChange: (type: string | undefined) => void;
}

/**
 * The type of the events, among the known types grouped by category, or a
 * type of a newer server, as is, that the search params hold.
 */
function TypeFilter({ value, onChange }: TypeFilterProps) {
  const { t } = useTranslation();
  const id = useId();
  const groups = groupAuditEventTypes(t);
  const known = groups.some((group) =>
    group.types.some(({ type }) => type === value),
  );

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{t("auditLog.filters.type")}</Label>
      <NativeSelect
        id={id}
        className={selectClassName}
        value={value ?? ""}
        onChange={(event) => {
          onChange(event.target.value || undefined);
        }}
      >
        <NativeSelectOption value="">
          {t("auditLog.filters.allTypes")}
        </NativeSelectOption>
        {groups.map((group) => (
          <NativeSelectOptGroup key={group.category} label={group.label}>
            {group.types.map(({ type, label }) => (
              <NativeSelectOption key={type} value={type}>
                {label}
              </NativeSelectOption>
            ))}
          </NativeSelectOptGroup>
        ))}
        {value !== undefined && !known && (
          <NativeSelectOption value={value}>{value}</NativeSelectOption>
        )}
      </NativeSelect>
    </div>
  );
}

interface UserFilterProps {
  label: string;
  value: number | undefined;
  /** The users of the instance, in the order to list them. */
  users: AdminUser[];
  /** Whether `users` holds every user of the instance. */
  status: UsersStatus;
  onChange: (id: number | undefined) => void;
}

/**
 * A user of the instance, by username. A user that the search params name
 * but the instance no longer has shows as deleted, or by id while the users
 * cannot be loaded.
 */
function UserFilter({
  label,
  value,
  users,
  status,
  onChange,
}: UserFilterProps) {
  const { t } = useTranslation();
  const id = useId();
  const listed = users.some((user) => user.id === value);

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect
        id={id}
        className={selectClassName}
        value={value === undefined ? "" : String(value)}
        onChange={(event) => {
          const { value: selected } = event.target;
          onChange(selected === "" ? undefined : Number(selected));
        }}
      >
        <NativeSelectOption value="">
          {t("auditLog.filters.allUsers")}
        </NativeSelectOption>
        {users.map((user) => (
          <NativeSelectOption key={user.id} value={String(user.id)}>
            {user.username}
          </NativeSelectOption>
        ))}
        {value !== undefined && !listed && (
          <NativeSelectOption value={String(value)}>
            {unlistedUserLabel(t, status, value)}
          </NativeSelectOption>
        )}
      </NativeSelect>
    </div>
  );
}

/** The name of the user `id` of the search params, whom `users` does not list. */
function unlistedUserLabel(t: TFunction, status: UsersStatus, id: number) {
  switch (status) {
    case "loading":
      return t("auditLog.filters.loadingUsers");
    case "complete":
      return t("auditLog.deletedUser");
    case "failed":
      return t("auditLog.filters.userId", { id });
  }
}

interface PeriodFilterProps {
  from: string | undefined;
  to: string | undefined;
  /** Called with the first and the last day once either changes. */
  onChange: (from: string | undefined, to: string | undefined) => void;
}

/**
 * A day typed into one of the fields of the period that the period does not
 * take, since it would end before it starts, with the period it was typed
 * against: it shows until the period changes.
 */
interface RejectedDay {
  field: "from" | "to";
  value: string;
  from: string | undefined;
  to: string | undefined;
}

/**
 * The first and the last day of the period. The pickers offer no last day
 * before the first, and a day typed out of that range shows why it is not
 * taken instead of changing the period.
 */
function PeriodFilter({ from, to, onChange }: PeriodFilterProps) {
  const { t } = useTranslation();
  const fromId = useId();
  const toId = useId();
  const errorId = useId();
  const [rejectedDay, setRejectedDay] = useState<RejectedDay>();
  // A rejected day shows until the period changes.
  const rejected =
    rejectedDay !== undefined &&
    rejectedDay.from === from &&
    rejectedDay.to === to
      ? rejectedDay
      : undefined;

  const change = (field: "from" | "to", value: string) => {
    const day = value === "" ? undefined : value;
    const next = field === "from" ? { from: day, to } : { from, to: day };
    if (
      next.from !== undefined &&
      next.to !== undefined &&
      next.to < next.from
    ) {
      setRejectedDay({ field, value, from, to });
      return;
    }
    setRejectedDay(undefined);
    onChange(next.from, next.to);
  };

  const dayField = (
    name: "from" | "to",
    id: string,
    label: string,
    value: string | undefined,
    bounds: { min?: string; max?: string },
  ) => {
    const invalid = rejected?.field === name;
    return (
      <div className="flex min-w-0 flex-col gap-2">
        <Label htmlFor={id}>{label}</Label>
        <Input
          id={id}
          type="date"
          value={invalid ? rejected.value : (value ?? "")}
          {...bounds}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          onChange={(event) => {
            change(name, event.target.value);
          }}
          className="h-11"
        />
      </div>
    );
  };

  return (
    <>
      {dayField(
        "from",
        fromId,
        t("auditLog.filters.firstDay"),
        from,
        to === undefined ? {} : { max: to },
      )}
      {dayField(
        "to",
        toId,
        t("auditLog.filters.lastDay"),
        to,
        from === undefined ? {} : { min: from },
      )}
      {rejected !== undefined && (
        <p
          id={errorId}
          className="text-sm text-destructive sm:col-span-2 lg:col-span-3"
        >
          {rejected.field === "from"
            ? t("auditLog.filters.firstDayAfterLast")
            : t("auditLog.filters.lastDayBeforeFirst")}
        </p>
      )}
    </>
  );
}
