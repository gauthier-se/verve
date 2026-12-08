import type { ListAdminAuditEventsData } from "@/api/generated";

/** The filters of the audit log, kept in the search params of its page. */
export interface AuditSearch {
  /** The type of the events, such as auth.login_failed. */
  type?: string;
  /** The id of the user who acted. */
  actor?: number;
  /** The id of the user the events are about. */
  subject?: number;
}

/** Whether `value` is the id of a user: a whole number from 1. */
function isUserId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/**
 * Reads the filters of the audit log from the raw search params of its page,
 * leaving out the values that are not valid.
 */
export function validateAuditSearch(
  search: Record<string, unknown>,
): AuditSearch {
  const { type, actor, subject } = search;
  return {
    ...(typeof type === "string" && type !== "" && { type }),
    ...(isUserId(actor) && { actor }),
    ...(isUserId(subject) && { subject }),
  };
}

/** The query of GET /api/v1/admin/audit for the filters of `search`. */
export function auditQuery(
  search: AuditSearch,
): NonNullable<ListAdminAuditEventsData["query"]> {
  return { ...search };
}
