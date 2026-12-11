import { http, HttpResponse } from "msw";
import { onTestFinished } from "vitest";

import type { AdminStatus } from "@/api/generated";
import { server } from "@/test/server";

/** The path of the status of the instance, for admins. */
export const adminStatusPath = "/api/v1/admin/status";

/** Answers GET /api/v1/admin/status with the configuration warnings of `codes`, in order. */
export function answerWarnings(...codes: string[]) {
  return http.get(adminStatusPath, () =>
    HttpResponse.json<AdminStatus>({
      warnings: codes.map((code) => ({ code })),
    }),
  );
}

/**
 * Counts the requests to GET /api/v1/admin/status until the end of the test.
 * The handlers answer them as before.
 */
export function countStatusRequests() {
  const requests = { count: 0 };
  const onRequest = ({ request }: { request: Request }) => {
    if (new URL(request.url).pathname === adminStatusPath) {
      requests.count++;
    }
  };
  server.events.on("request:start", onRequest);
  onTestFinished(() => {
    server.events.removeListener("request:start", onRequest);
  });
  return requests;
}
