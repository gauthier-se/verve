import type { Locator } from "@playwright/test";

import { expect, test } from "./fixtures";
import { fakeBodyMassPriorities } from "./metrics";
import { fakeAdminSession } from "./session";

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
  await fakeAdminSession(page);
  await fakeBodyMassPriorities(page, priorities);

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
