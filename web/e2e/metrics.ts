import type { Page } from "@playwright/test";

/** The body mass, a discrete type, which the user has data of. */
const bodyMass = {
  key: "body_mass",
  identifier: "HKQuantityTypeIdentifierBodyMass",
  curated: true,
  aggregation: "discrete",
  group: "body",
  kind: "quantity",
  unit: "kg",
  values: [],
  availability: {
    count: 730,
    firstAt: "2025-01-15T08:00:00Z",
    lastAt: "2026-11-09T07:00:00Z",
  },
};

/**
 * Answers the metric types with the body mass alone: the server would answer
 * 401 to a session it did not open.
 */
export async function fakeBodyMassType(page: Page) {
  await page.route("/api/v1/metrics", (route) =>
    route.fulfill({ json: { items: [bodyMass] } }),
  );
}

/**
 * Answers the metric types with the body mass alone, and its priorities with
 * `priorities`.
 */
export async function fakeBodyMassPriorities(page: Page, priorities: unknown) {
  await fakeBodyMassType(page);
  await page.route("/api/v1/metrics/body_mass/sources", (route) =>
    route.fulfill({ json: priorities }),
  );
}
