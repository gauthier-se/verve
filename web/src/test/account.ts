import { http, HttpResponse } from "msw";

import type {
  ChangePasswordInputBody,
  DeleteAccountInputBody,
} from "@/api/generated";
import { problemResponse } from "@/test/problem";
import { server } from "@/test/server";

/** The path of the password of the user of the session. */
export const passwordPath = "/api/v1/account/password";

/** The path of the account of the user of the session. */
export const accountPath = "/api/v1/account";

/**
 * Answers POST /api/v1/account/password with 204, as the server does for a
 * right current password and a new password that follows the policy, and
 * returns the bodies it receives.
 */
export function acceptPasswordChange() {
  const bodies: ChangePasswordInputBody[] = [];
  server.use(
    http.post<never, ChangePasswordInputBody>(
      passwordPath,
      async ({ request }) => {
        bodies.push(await request.json());
        return new HttpResponse(null, { status: 204 });
      },
    ),
  );
  return bodies;
}

/**
 * Answers DELETE /api/v1/account with 202, as the server does for the right
 * password once it disabled the account and queued its deletion, and returns
 * the bodies it receives.
 */
export function acceptAccountDeletion() {
  const bodies: DeleteAccountInputBody[] = [];
  server.use(
    http.delete<never, DeleteAccountInputBody>(
      accountPath,
      async ({ request }) => {
        bodies.push(await request.json());
        return new HttpResponse(null, { status: 202 });
      },
    ),
  );
  return bodies;
}

interface Rejection {
  status: number;
  code: string;
  /** The wait of the Retry-After header, in seconds, for `rate_limited`. */
  retryAfter?: number;
}

/**
 * An error response of the API with the problem of `code`, and the
 * Retry-After header when `retryAfter` gives a wait.
 */
export function rejection({ status, code, retryAfter }: Rejection) {
  const response = problemResponse({ title: "Error", status, code });
  if (retryAfter !== undefined) {
    response.headers.set("Retry-After", String(retryAfter));
  }
  return response;
}
