import { http, HttpResponse } from "msw";

import type { AdminStatus } from "@/api/generated";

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
