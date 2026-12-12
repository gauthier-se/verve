import type { Page } from "@playwright/test";

/**
 * Chooses the entry `name` of the navigation that a phone keeps in More, such
 * as Imports or Sign out: through the More menu of the tab bar on a phone,
 * and in the sidebar on a wide screen. The page must show the navigation.
 */
export async function chooseInNavigation(page: Page, name: string) {
  const more = page
    .getByRole("navigation", { name: "Tab bar" })
    .getByRole("button", { name: /^More/ });
  if (await more.isVisible()) {
    await more.click();
    await page.getByRole("menuitem", { name, exact: true }).click();
    return;
  }
  const sidebar = page.getByRole("navigation", { name: "Main" });
  await sidebar
    .getByRole("link", { name, exact: true })
    .or(sidebar.getByRole("button", { name, exact: true }))
    .click();
}
