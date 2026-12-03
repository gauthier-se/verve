import { HttpResponse } from "msw";

import type { Problem } from "@/api/generated";

/** An error response as the Verve API sends it: a problem with its status. */
export function problemResponse(problem: Omit<Problem, "type">) {
  return HttpResponse.json(
    { type: "about:blank", ...problem },
    {
      status: problem.status,
      headers: { "Content-Type": "application/problem+json" },
    },
  );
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
