import { admin } from "./admin";
import { expect, test } from "./fixtures";
import { readSetupLink } from "./setup-link";

// The wizard proposes the timezone of the browser.
test.use({ timezoneId: "Asia/Tokyo" });

test("given the built binary on an empty data directory, when the installer opens the setup link of its log and completes the wizard, then the admin can sign out and log in", async ({
  page,
  baseURL,
}) => {
  if (baseURL === undefined) {
    throw new Error("The project has no base URL");
  }
  // The binary prints the link before it is ready, but e2e/server.ts may not
  // have written it yet.
  let link: string | undefined;
  await expect
    .poll(async () => (link = await readSetupLink(baseURL)), {
      message:
        "e2e/server.ts wrote no setup link: the instance already has a user, or Playwright reused a server that it did not start",
    })
    .toBeDefined();
  if (link === undefined) {
    throw new Error("The server printed no setup link");
  }
  expect(new URL(link, baseURL).hash).not.toBe("");

  await page.goto(link);

  await expect(
    page.getByRole("heading", { level: 2, name: "Admin account" }),
  ).toBeVisible();
  // The token has left the address bar and the history entry.
  expect(page.url()).toBe(new URL("/setup", baseURL).href);
  await page.getByLabel("Username").fill(admin.username);
  await page.getByLabel("Password", { exact: true }).fill(admin.password);
  await page.getByLabel("Confirm password").fill(admin.password);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.getByLabel("Timezone")).toHaveValue("Asia/Tokyo");
  await page.getByRole("button", { name: "Continue" }).click();

  await page.getByRole("link", { name: "Open Verve" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Verve" }),
  ).toBeVisible();

  // A phone signs out from More, a wide screen from the sidebar.
  const more = page
    .getByRole("navigation", { name: "Tab bar" })
    .getByRole("button", { name: /^More/ });
  if (await more.isVisible()) {
    await more.click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
  } else {
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("button", { name: "Sign out" })
      .click();
  }
  await expect(
    page.getByRole("heading", { level: 1, name: "Log in" }),
  ).toBeVisible();

  await page.getByLabel("Username or email").fill(admin.username);
  await page.getByLabel("Password").fill(admin.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Verve" }),
  ).toBeVisible();
  // The timezone of the wizard is stored: the app does not ask for it again.
  await expect(page.getByRole("dialog")).toBeHidden();
});
