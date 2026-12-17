import { http, HttpResponse } from "msw";
import { onTestFinished, vi } from "vitest";

import { meta, server } from "@/test/server";

/**
 * Makes the browser report `languages`, in order, as its languages until the
 * end of the test.
 */
export function stubBrowserLanguages(languages: string[]) {
  const all = vi
    .spyOn(navigator, "languages", "get")
    .mockReturnValue(languages);
  const first = vi
    .spyOn(navigator, "language", "get")
    .mockReturnValue(languages[0] ?? "");
  onTestFinished(() => {
    all.mockRestore();
    first.mockRestore();
  });
}

/** Answers GET /api/v1/meta with `defaultLanguage` as the default language of the instance. */
export function answerDefaultLanguage(defaultLanguage: string) {
  server.use(
    http.get("/api/v1/meta", () =>
      HttpResponse.json({ ...meta, defaultLanguage }),
    ),
  );
}
