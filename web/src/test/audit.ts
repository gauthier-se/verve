import { http, HttpResponse } from "msw";

import type { AuditEvent, AuditUser } from "@/api/generated";
import { problemResponse } from "@/test/problem";
import { admin, member, server } from "@/test/server";

/** The path of the audit events of the user of the session. */
export const accountAuditPath = "/api/v1/account/audit";

/** `member`, alice, as an audit event names her. */
export const aliceInEvents: AuditUser = {
  id: member.id,
  username: member.username,
  deleted: false,
};

/** An admin other than `member`, as an audit event names them. */
export const rootInEvents: AuditUser = {
  id: 9,
  username: "root",
  deleted: false,
};

/** A user who no longer exists, as an audit event names them. */
export const deletedInEvents: AuditUser = { id: 7, deleted: true };

/** `admin`, as an audit event names them. */
export const adminInEvents: AuditUser = {
  id: admin.id,
  username: admin.username,
  deleted: false,
};

/** Builds an event of `type` at `occurredAt`, occurring once. */
function event(
  id: number,
  type: string,
  occurredAt: string,
  fields: Partial<AuditEvent> = {},
): AuditEvent {
  return {
    id,
    type,
    occurredAt,
    lastAt: occurredAt,
    count: 1,
    payload: {},
    ...fields,
  };
}

/**
 * Alice logging in from 198.51.100.7, with the browser and the device of
 * `agent`, each left out when unknown.
 */
export function aliceLoginWith(
  agent: Pick<AuditEvent, "browser" | "device">,
): AuditEvent {
  return event(6, "auth.login_succeeded", "2026-11-10T08:30:00Z", {
    actor: aliceInEvents,
    clientIp: "198.51.100.7",
    userAgent: "Mozilla/5.0 (iPhone) Safari/604.1",
    ...agent,
    payload: { method: "password" },
  });
}

/** Alice logging in from Safari on her iPhone. */
export const aliceLogin = aliceLoginWith({
  browser: "Safari",
  device: "iPhone",
});

/** root disabling the account of alice, from Firefox on a Mac. */
export const disabledByRoot = event(
  5,
  "user.disabled",
  "2026-11-09T17:00:00Z",
  {
    actor: rootInEvents,
    subject: aliceInEvents,
    clientIp: "192.0.2.20",
    userAgent: "Mozilla/5.0 (Macintosh) Firefox/132.0",
    browser: "Firefox",
    device: "Mac",
  },
);

/**
 * 22 failed logins on the account of alice from one client, whose user agent
 * names no known browser or device, aggregated into one event.
 */
export const failedLogins = event(
  4,
  "auth.login_failed",
  "2026-11-08T07:00:00Z",
  {
    subject: aliceInEvents,
    clientIp: "203.0.113.7",
    userAgent: "curl/8.11.0",
    payload: { attempted: "alice" },
    count: 22,
    lastAt: "2026-11-08T07:09:30Z",
  },
);

/** The command line enabling the account of alice, without a client. */
export const enabledByTheSystem = event(
  3,
  "user.enabled",
  "2026-11-07T12:00:00Z",
  { subject: aliceInEvents },
);

/** A user deleted since then changing the role of alice. */
export const roleChangedByDeletedUser = event(
  2,
  "user.role_changed",
  "2026-11-06T12:00:00Z",
  {
    actor: deletedInEvents,
    subject: aliceInEvents,
    payload: { from: "admin", to: "member" },
  },
);

/** An event of a type that a newer server records, by alice. */
export const unknownTypeEvent = event(
  1,
  "auth.passkey_added",
  "2026-11-05T12:00:00Z",
  { actor: aliceInEvents },
);

/** A scheduled backup, recorded by the system, about no user. */
export const scheduledBackup = event(
  8,
  "backup.created",
  "2026-11-04T02:00:00Z",
  {
    payload: {
      reason: "scheduled",
      file: "verve-0.4.0-20261104T020000Z-scheduled.tar.zst",
    },
  },
);

/** The events of alice, newest first, as the server lists them. */
export const aliceEvents = [
  aliceLogin,
  disabledByRoot,
  failedLogins,
  enabledByTheSystem,
  roleChangedByDeletedUser,
  unknownTypeEvent,
];

interface FakeAccountAuditOptions {
  /** The number of events of a page. */
  pageSize?: number;
}

/**
 * Fakes GET /api/v1/account/audit with `events`, newest first, as the server
 * lists them. It pages through them by `pageSize`, with the index of the next
 * one as its cursor, and answers 422 to another cursor, as the server does to
 * a cursor that it did not produce. Returns the cursors of the requests it
 * receives, undefined for the first page.
 */
export function fakeAccountAudit(
  events: AuditEvent[],
  { pageSize = 50 }: FakeAccountAuditOptions = {},
) {
  const cursors: (string | undefined)[] = [];

  server.use(
    http.get(accountAuditPath, ({ request }) => {
      const cursor = new URL(request.url).searchParams.get("cursor");
      cursors.push(cursor ?? undefined);
      if (cursor !== null && !/^\d+$/.test(cursor)) {
        return problemResponse({
          title: "Unprocessable Entity",
          status: 422,
          code: "validation_failed",
        });
      }
      const start = Number(cursor ?? 0);
      const next = start + pageSize;
      return HttpResponse.json({
        items: events.slice(start, next),
        ...(next < events.length && { nextCursor: String(next) }),
      });
    }),
  );

  return { cursors };
}

/** The path of every audit event of the instance, for admins. */
export const adminAuditPath = "/api/v1/admin/audit";

/** The filters of GET /api/v1/admin/audit, which the fake applies. */
function matchesFilters(event: AuditEvent, query: URLSearchParams) {
  const type = query.get("type");
  const actor = query.get("actor");
  const subject = query.get("subject");
  const from = query.get("from");
  const to = query.get("to");
  return (
    (type === null || event.type === type) &&
    (actor === null || String(event.actor?.id) === actor) &&
    (subject === null || String(event.subject?.id) === subject) &&
    (from === null || Date.parse(event.lastAt) >= Date.parse(from)) &&
    (to === null || Date.parse(event.occurredAt) < Date.parse(to))
  );
}

interface FakeAdminAuditOptions {
  /** The number of events of a page. */
  pageSize?: number;
}

/**
 * Fakes GET /api/v1/admin/audit with `events`, newest first, as the server
 * lists them. It keeps the events that match the filters of the request, as
 * the server does, and pages through them by `pageSize`, with the index of
 * the next one as its cursor, answering 422 to another cursor. Returns the
 * query of each request it receives, as an object of its parameters.
 */
export function fakeAdminAudit(
  events: AuditEvent[],
  { pageSize = 50 }: FakeAdminAuditOptions = {},
) {
  const queries: Record<string, string>[] = [];

  server.use(
    http.get(adminAuditPath, ({ request }) => {
      const query = new URL(request.url).searchParams;
      queries.push(Object.fromEntries(query));
      const cursor = query.get("cursor");
      if (cursor !== null && !/^\d+$/.test(cursor)) {
        return problemResponse({
          title: "Unprocessable Entity",
          status: 422,
          code: "validation_failed",
        });
      }
      const matching = events.filter((event) => matchesFilters(event, query));
      const start = Number(cursor ?? 0);
      const next = start + pageSize;
      return HttpResponse.json({
        items: matching.slice(start, next),
        ...(next < matching.length && { nextCursor: String(next) }),
      });
    }),
  );

  return { queries };
}
