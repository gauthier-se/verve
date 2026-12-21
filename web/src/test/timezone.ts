import { vi } from "vitest";

/** The path of the preferences of the user of the session. */
export const preferencesPath = "/api/v1/account/preferences";

/**
 * Makes the browser report `timeZone` as its timezone, until the test restores
 * its mocks.
 */
export function stubBrowserTimezone(timeZone: string) {
  const options = new Intl.DateTimeFormat().resolvedOptions();
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    ...options,
    timeZone,
  });
}
