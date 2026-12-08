import { http, HttpResponse } from "msw";

import type { AdminUser } from "@/api/generated";
import { problemResponse } from "@/test/problem";
import { admin, member, server } from "@/test/server";

/** The path of the users of the instance, for admins. */
export const adminUsersPath = "/api/v1/admin/users";

/**
 * dave, a member created at the command line late on November 12 in UTC,
 * already November 13 in Paris, who never logged in and has no data.
 */
export const dave: AdminUser = {
  id: 5,
  username: "dave",
  email: "dave@example.com",
  role: "member",
  status: "active",
  createdAt: "2026-11-12T23:30:00Z",
  activeTokens: 0,
  samples: 0,
  storageBytes: 0,
  lastIngestions: {},
};

/** carol, a member whose account is being deleted. */
export const carol: AdminUser = {
  id: 4,
  username: "carol",
  email: "carol@example.com",
  role: "member",
  status: "deleting",
  createdAt: "2026-11-05T10:00:00Z",
  lastLoginAt: "2026-11-06T10:00:00Z",
  activeTokens: 0,
  samples: 5_120,
  storageBytes: 911_360,
  lastIngestions: {
    native: "2026-11-06T10:05:00Z",
    cli: "2026-11-06T09:00:00Z",
  },
};

/**
 * `member`, alice, disabled, with two active tokens and data from an Apple
 * Health export and Health Auto Export, the latter listed first by the API.
 */
export const alice: AdminUser = {
  id: member.id,
  username: member.username,
  email: "alice@example.com",
  role: "member",
  status: "disabled",
  createdAt: "2026-10-01T09:00:00Z",
  lastLoginAt: "2026-11-10T08:30:00Z",
  activeTokens: 2,
  samples: 1_234_567,
  storageBytes: 219_753_000,
  lastIngestions: {
    hae: "2026-11-11T07:00:00Z",
    xml: "2026-11-01T18:00:00Z",
  },
};

/** `admin`, without an email, the first account of the instance. */
export const adminUser: AdminUser = {
  id: admin.id,
  username: admin.username,
  role: "admin",
  status: "active",
  createdAt: "2026-09-01T08:00:00Z",
  lastLoginAt: "2026-11-11T11:00:00Z",
  activeTokens: 1,
  samples: 34_567_890,
  storageBytes: 6_153_084_420,
  lastIngestions: { native: "2026-11-11T06:00:00Z" },
};

/** The users of the instance, newest first, as the server lists them. */
export const allUsers = [dave, carol, alice, adminUser];

interface FakeAdminUsersOptions {
  /** The number of users of a page. */
  pageSize?: number;
}

/**
 * Fakes GET /api/v1/admin/users with `users`, newest first, as the server
 * lists them. It pages through them by `pageSize`, with the index of the next
 * one as its cursor, and answers 422 to another cursor, as the server does to
 * a cursor that it did not produce. Returns the cursors of the requests it
 * receives, undefined for the first page.
 */
export function fakeAdminUsers(
  users: AdminUser[] = allUsers,
  { pageSize = 50 }: FakeAdminUsersOptions = {},
) {
  const cursors: (string | undefined)[] = [];

  server.use(
    http.get(adminUsersPath, ({ request }) => {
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
        items: users.slice(start, next),
        ...(next < users.length && { nextCursor: String(next) }),
      });
    }),
  );

  return { cursors };
}
