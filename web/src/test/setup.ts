import "@testing-library/jest-dom/vitest";

import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";

import { initI18n } from "@/i18n";
import { stubColorScheme } from "@/test/color-scheme";
import { server } from "@/test/server";

// jsdom does not implement scrolling, and TanStack Router resets the scroll
// position on every navigation.
window.scrollTo = () => undefined;

beforeAll(() => {
  // Fail on any request without a handler. MSW 3 renamed MSW 2's
  // `onUnhandledRequest` option to `onUnhandledFrame`.
  server.listen({ onUnhandledFrame: "error" });
});

beforeEach(async () => {
  // A fresh instance per test, in English (the jsdom browser language).
  await initI18n();
  // jsdom has no matchMedia: the system prefers light, unless a test says otherwise.
  stubColorScheme("light");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  server.resetHandlers();
});

afterAll(() => {
  server.close();
});
