import type { Locator, Page } from "@playwright/test";

import { expect, test } from "./fixtures";

/** The body mass, which the user has data of. */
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

/** The priorities of the body mass: a scale, an app and manual entries. */
const priorities = {
  order: [
    { id: 4, displayName: "Withings", kind: "scale" },
    { id: 8, displayName: "MyFitnessPal", kind: "app" },
    { id: 3, displayName: "Health", kind: "manual" },
  ],
  ignored: [],
  combine: false,
};

/**
 * Fakes a session of an admin, without import or configuration warning, and
 * the priorities of the body mass: the server would answer 401 to a session
 * it did not open.
 */
async function fakeSession(page: Page) {
  await page.route(
    (url) => url.pathname === "/api/v1/imports",
    (route) => route.fulfill({ json: { items: [] } }),
  );
  await page.route("/api/v1/admin/status", (route) =>
    route.fulfill({ json: { warnings: [] } }),
  );
  await page.route("/api/v1/auth/me", (route) =>
    route.fulfill({
      json: { id: 1, username: "admin", role: "admin", timezone: "UTC" },
    }),
  );
  await page.route("/api/v1/metrics", (route) =>
    route.fulfill({ json: { items: [bodyMass] } }),
  );
  await page.route("/api/v1/metrics/body_mass/sources", (route) =>
    route.fulfill({ json: priorities }),
  );
}

/** The center of `target`, which must be visible. */
async function center(target: Locator) {
  const bounds = await target.boundingBox();
  if (bounds === null) {
    throw new Error("the element is not visible");
  }
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

test("given the editor of a type, when the user drags a source by its handle above the first one with the mouse, then the order changes on the page", async ({
  page,
}) => {
  await fakeSession(page);

  await page.goto("/settings/priorities/body_mass");
  const list = page.getByRole("list", { name: "Sources in order" });
  const items = list.getByRole("listitem");
  await expect(items).toHaveCount(3);

  const from = await center(list.getByRole("button", { name: "Move Health" }));
  const to = await center(items.first());
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // Moving in steps lets the list follow the pointer, as a hand would.
  await page.mouse.move(from.x, to.y - 10, { steps: 20 });
  await page.mouse.up();

  await expect(items.nth(0)).toContainText("Health");
  await expect(items.nth(1)).toContainText("Withings");
  await expect(items.nth(2)).toContainText("MyFitnessPal");
  await expect(
    page.getByRole("status").getByText("Unsaved changes."),
  ).toBeVisible();
});
