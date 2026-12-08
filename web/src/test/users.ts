import { http, HttpResponse } from "msw";

import type {
  AdminUser,
  CreateInvitationInputBody,
  DeleteUserInputBody,
  Invitation,
  ResetLink,
  SetUserRoleInputBody,
  SetUserStatusInputBody,
} from "@/api/generated";
import { problemResponse } from "@/test/problem";
import { admin, member, server } from "@/test/server";

/** The path of the users of the instance, for admins. */
export const adminUsersPath = "/api/v1/admin/users";

/** The path of the invitations, for admins. */
export const invitationsPath = "/api/v1/admin/invitations";

/** The synthetic token of the links that `fakeInvitations` answers. */
export const invitationToken = "Xk3vT9qLm2Rw7Yp4Hn8Bc1Zs6Df0Gj5Ka3Ue9Wo2Qi7";

/** How long an invitation stays valid, in milliseconds. */
const invitationValidity = 72 * 60 * 60 * 1000;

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

interface FakeInvitationsOptions {
  /**
   * The VERVE_PUBLIC_URL of the server, which the link starts with. Without
   * one, the link is a path.
   */
  publicUrl?: string;
}

/** The case-insensitive form of a username or an email. */
function fold(text: string) {
  return text.toLowerCase();
}

/**
 * Fakes POST /api/v1/admin/invitations for an instance with `users`. A
 * username of 0 or more than 64 characters, or with an @ or whitespace,
 * answers 422 username_invalid, and an email without an @ 422
 * email_invalid. A username or email that a user has, ignoring case, answers
 * 409 username_taken or email_taken. Any other invitation answers 201 with
 * its link, `<publicUrl>/invite#<invitationToken>`, as the server does.
 * Returns the bodies of the invitations it receives.
 */
export function fakeInvitations(
  users: AdminUser[] = allUsers,
  { publicUrl = "" }: FakeInvitationsOptions = {},
) {
  const created: CreateInvitationInputBody[] = [];

  server.use(
    http.post<never, CreateInvitationInputBody>(
      invitationsPath,
      async ({ request }) => {
        const body = await request.json();
        created.push(body);
        const { username, email, role } = body;
        const length = Array.from(username).length;
        if (length === 0 || length > 64 || /[@\s]/u.test(username)) {
          return problemResponse({
            title: "Unprocessable Entity",
            status: 422,
            code: "username_invalid",
          });
        }
        if (email !== undefined && !email.includes("@")) {
          return problemResponse({
            title: "Unprocessable Entity",
            status: 422,
            code: "email_invalid",
          });
        }
        if (users.some((user) => fold(user.username) === fold(username))) {
          return problemResponse({
            title: "Conflict",
            status: 409,
            code: "username_taken",
          });
        }
        if (
          email !== undefined &&
          users.some(
            (user) =>
              user.email !== undefined && fold(user.email) === fold(email),
          )
        ) {
          return problemResponse({
            title: "Conflict",
            status: 409,
            code: "email_taken",
          });
        }
        const invitation: Invitation = {
          id: created.length,
          username,
          ...(email !== undefined && { email }),
          role,
          expiresAt: new Date(Date.now() + invitationValidity).toISOString(),
          link: `${publicUrl}/invite#${invitationToken}`,
        };
        return HttpResponse.json(invitation, { status: 201 });
      },
    ),
  );

  return { created };
}

/** The synthetic token of the links that `fakeUserActions` answers. */
export const resetToken = "Rp7Lw2Nx9Kd4Vb6Hs1Qt8Mz3Fy5Cj0Ga2Ue7Wo4Xi9";

/** How long a password reset link stays valid, in milliseconds. */
const resetValidity = 24 * 60 * 60 * 1000;

/** A request of an admin about the account of a user. */
export type UserAction =
  | { action: "role"; id: number; body: SetUserRoleInputBody }
  | { action: "status"; id: number; body: SetUserStatusInputBody }
  | { action: "reset"; id: number }
  | { action: "delete"; id: number; body: DeleteUserInputBody };

interface FakeUserActionsOptions {
  /**
   * The VERVE_PUBLIC_URL of the server, which a reset link starts with.
   * Without one, the link is a path.
   */
  publicUrl?: string;
}

/**
 * Fakes the requests of an admin about the account of one of `users`: PUT
 * /api/v1/admin/users/{id}/role and /status answer 200 with the user and its
 * new role or status, POST /api/v1/admin/users/{id}/password-reset answers
 * 201 with a link, `<publicUrl>/reset-password#<resetToken>`, and DELETE
 * /api/v1/admin/users/{id} answers 202 with the user being deleted, or 422
 * confirmation_mismatch when the confirmation is not the exact username. An
 * unknown user answers 404 not_found. The users of the list do not change, as
 * when another page answered them before. Returns the requests it receives.
 */
export function fakeUserActions(
  users: AdminUser[] = allUsers,
  { publicUrl = "" }: FakeUserActionsOptions = {},
) {
  const requests: UserAction[] = [];
  const notFound = () =>
    problemResponse({ title: "Not Found", status: 404, code: "not_found" });
  const find = (id: string) => users.find((user) => String(user.id) === id);

  server.use(
    http.put<{ id: string }, SetUserRoleInputBody>(
      `${adminUsersPath}/:id/role`,
      async ({ params, request }) => {
        const body = await request.json();
        requests.push({ action: "role", id: Number(params.id), body });
        const user = find(params.id);
        return user === undefined
          ? notFound()
          : HttpResponse.json({ ...user, role: body.role });
      },
    ),
    http.put<{ id: string }, SetUserStatusInputBody>(
      `${adminUsersPath}/:id/status`,
      async ({ params, request }) => {
        const body = await request.json();
        requests.push({ action: "status", id: Number(params.id), body });
        const user = find(params.id);
        return user === undefined
          ? notFound()
          : HttpResponse.json({ ...user, status: body.status });
      },
    ),
    http.post<{ id: string }>(
      `${adminUsersPath}/:id/password-reset`,
      ({ params }) => {
        requests.push({ action: "reset", id: Number(params.id) });
        const user = find(params.id);
        if (user === undefined) {
          return notFound();
        }
        const link: ResetLink = {
          userId: user.id,
          expiresAt: new Date(Date.now() + resetValidity).toISOString(),
          link: `${publicUrl}/reset-password#${resetToken}`,
        };
        return HttpResponse.json(link, { status: 201 });
      },
    ),
    http.delete<{ id: string }, DeleteUserInputBody>(
      `${adminUsersPath}/:id`,
      async ({ params, request }) => {
        const body = await request.json();
        requests.push({ action: "delete", id: Number(params.id), body });
        const user = find(params.id);
        if (user === undefined) {
          return notFound();
        }
        if (body.confirmation !== user.username) {
          return problemResponse({
            title: "Unprocessable Entity",
            status: 422,
            code: "confirmation_mismatch",
          });
        }
        return HttpResponse.json(
          { ...user, status: "deleting" },
          { status: 202 },
        );
      },
    ),
  );

  return { requests };
}
