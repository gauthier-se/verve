import type { i18n } from "i18next";
import { http, HttpResponse } from "msw";
import { onTestFinished, vi } from "vitest";

import { initI18n } from "@/i18n";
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

/**
 * Shows the app in `lng` until the end of the test: the browser reports it as
 * its only language, which the app shows on the pages without a session and
 * for a user without a language preference, and a fresh i18n instance starts
 * in it.
 */
export function startInLanguage(lng: string): Promise<i18n> {
  stubBrowserLanguages([lng]);
  return initI18n();
}

/** Answers GET /api/v1/meta with `defaultLanguage` as the default language of the instance. */
export function answerDefaultLanguage(defaultLanguage: string) {
  server.use(
    http.get("/api/v1/meta", () =>
      HttpResponse.json({ ...meta, defaultLanguage }),
    ),
  );
}
