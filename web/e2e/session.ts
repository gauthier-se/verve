import type { Page } from "@playwright/test";

/**
 * Answers the imports of the faked session, which the import banner of every
 * protected page lists: the server would answer 401 to a session it did not
 * open.
 */
export async function fakeImports(page: Page, items: unknown[] = []) {
  await page.route(
    (url) => url.pathname === "/api/v1/imports",
    (route) => route.fulfill({ json: { items } }),
  );
}

/** The preferences of the faked session, without any choice. */
const noPreferences = {
  timezone: "Europe/Paris",
  language: null,
  unitSystem: null,
  units: {
    weight: null,
    distance: null,
    height: null,
    energy: null,
    temperature: null,
    elevation: null,
  },
  theme: null,
  weekStart: null,
  sleepWindowStart: null,
  staleThresholdHours: null,
  goals: {
    steps: null,
    sleepMinutes: null,
    exerciseMinutesPerWeek: null,
  },
  heartRate: {
    maxHeartRate: null,
    restingHeartRate: null,
    zoneMethod: null,
    zoneBounds: null,
  },
  todayLayout: null,
};

/**
 * Answers the preferences of the faked session, without any choice, which
 * the app shell reads on every protected page to apply the language and the
 * theme: the server would answer 401 to a session it did not open.
 */
export async function fakePreferences(page: Page) {
  await page.route("/api/v1/account/preferences", (route) =>
    route.fulfill({ json: noPreferences }),
  );
}

/**
 * Answers the preferences of the faked session, starting without any
 * choice, and stores the preferences that a PATCH sends, as the server does
 * for the whole objects that the preferences page sends.
 */
export async function fakeEditablePreferences(page: Page) {
  let stored: Record<string, unknown> = noPreferences;
  await page.route("/api/v1/account/preferences", async (route) => {
    if (route.request().method() === "PATCH") {
      stored = {
        ...stored,
        ...(route.request().postDataJSON() as Record<string, unknown>),
      };
    }
    await route.fulfill({ json: stored });
  });
}

/**
 * Answers the profile of the faked session with values of Apple Health, and
 * stores the values that a PATCH sends with the origin of the user.
 */
export async function fakeProfile(page: Page) {
  let stored: Record<string, unknown> = {
    dateOfBirth: { value: "1989-04-12", origin: "apple_health" },
    sex: { value: "female", origin: "apple_health" },
    height: { value: 1.72, origin: "apple_health" },
  };
  await page.route("/api/v1/account/profile", async (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      for (const [field, value] of Object.entries(body)) {
        if (value !== null) {
          stored = { ...stored, [field]: { value, origin: "user" } };
        }
      }
    }
    await route.fulfill({ json: stored });
  });
}

/**
 * Answers the effective heart rate values of the faked session: an estimated
 * maximum, a median resting heart rate, their zones, and a suggested
 * maximum, which shows the longest texts of the Heart rate section.
 */
export async function fakeHeartRate(page: Page) {
  await page.route("/api/v1/account/heart-rate", (route) =>
    route.fulfill({
      json: {
        maxHeartRate: { value: 177, origin: "estimated" },
        restingHeartRate: { value: 52, origin: "median" },
        zoneMethod: "percent_max",
        zones: [89, 106, 124, 142, 159],
        suggestedMaxHeartRate: 191,
      },
    }),
  );
}

/**
 * Answers the status of the instance with the configuration warnings of
 * `codes`, which the navigation of an admin reads on every protected page:
 * the server would answer 401 to a session it did not open.
 */
export async function fakeAdminStatus(page: Page, ...codes: string[]) {
  await page.route("/api/v1/admin/status", (route) =>
    route.fulfill({ json: { warnings: codes.map((code) => ({ code })) } }),
  );
}

/** The session of the faked admin, which the sessions page lists. */
export const currentSession = {
  id: "q4Xk2mVt9LwZ8rNb",
  browser: "Firefox",
  device: "Mac",
  clientIp: "192.0.2.20",
  method: "password",
  lastSeenAt: "2026-11-11T11:58:00Z",
  current: true,
};

/**
 * Fakes the session of an admin with a timezone, its preferences, its
 * imports, the list of its sessions, with the current one only, and a
 * configuration warning, which the admin pages show at their top.
 */
export async function fakeAdminSession(page: Page) {
  await fakePreferences(page);
  await fakeImports(page);
  await fakeAdminStatus(page, "public_url_missing");
  await page.route("/api/v1/account/sessions", (route) =>
    route.fulfill({ json: { items: [currentSession] } }),
  );
  await page.route("/api/v1/auth/me", (route) =>
    route.fulfill({
      json: {
        id: 1,
        username: "admin",
        role: "admin",
        timezone: "Europe/Paris",
      },
    }),
  );
}
