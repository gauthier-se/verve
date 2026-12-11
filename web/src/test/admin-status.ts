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
 * Records the path of every request that starts until the end of the test,
 * in order. The handlers answer them as before.
 */
export function recordRequests() {
  const paths: string[] = [];
  const onRequest = ({ request }: { request: Request }) => {
    paths.push(new URL(request.url).pathname);
  };
  server.events.on("request:start", onRequest);
  onTestFinished(() => {
    server.events.removeListener("request:start", onRequest);
  });
  return paths;
}
