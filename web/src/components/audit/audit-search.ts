import type { ListAdminAuditEventsData } from "@/api/generated";
import { isDay, nextDay, startOfDay, toRfc3339 } from "@/lib/days";

/**
 * The filters of the audit log, kept in the search params of its page. Each
 * is undefined when it is not set.
 */
export interface AuditSearch {
  /** The type of the events, such as auth.login_failed. */
  type?: string | undefined;
  /** The id of the user who acted. */
  actor?: number | undefined;
  /** The id of the user the events are about. */
  subject?: number | undefined;
  /** The first day of the period, YYYY-MM-DD, in the timezone of the admin. */
  from?: string | undefined;
  /** The last day of the period, included, never before `from`. */
  to?: string | undefined;
}

/** Whether `value` is the id of a user: a whole number from 1. */
function isUserId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/**
 * Reads the filters of the audit log from the raw search params of its page.
 * A value that is not valid, or a last day before the first, is undefined:
 * the router keeps the raw value of a param that the result leaves out.
 */
export function validateAuditSearch(
  search: Record<string, unknown>,
): AuditSearch {
  const { type, actor, subject, from, to } = search;
  const first = isDay(from) ? from : undefined;
  return {
    type: typeof type === "string" && type !== "" ? type : undefined,
    actor: isUserId(actor) ? actor : undefined,
    subject: isUserId(subject) ? subject : undefined,
    from: first,
    to:
      // The day after the last is the end of the period that the app sends.
      isDay(to) && isDay(nextDay(to)) && (first === undefined || to >= first)
        ? to
        : undefined,
  };
}

/** Whether `search` holds any filter. */
export function hasFilters({ type, actor, subject, from, to }: AuditSearch) {
  return [type, actor, subject, from, to].some((value) => value !== undefined);
}

/** `search` with its filter `key` set to `value`, undefined to clear it. */
export function withFilter<K extends keyof AuditSearch>(
  search: AuditSearch,
  key: K,
  value: AuditSearch[K],
): AuditSearch {
  return { ...search, [key]: value };
}

/**
 * The query of GET /api/v1/admin/audit for the filters of `search`. The
 * period runs from the start of its first day to the start of the day after
 * its last, in `timeZone`.
 */
export function auditQuery(
  { type, actor, subject, from, to }: AuditSearch,
  timeZone: string,
): NonNullable<ListAdminAuditEventsData["query"]> {
  return {
    ...(type !== undefined && { type }),
    ...(actor !== undefined && { actor }),
    ...(subject !== undefined && { subject }),
    ...(from !== undefined && {
      from: toRfc3339(startOfDay(from, timeZone)),
    }),
    ...(to !== undefined && {
      to: toRfc3339(startOfDay(nextDay(to), timeZone)),
    }),
  };
}
