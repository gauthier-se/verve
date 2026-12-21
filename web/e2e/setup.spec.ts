import { admin } from "./admin";
import { expect, test } from "./fixtures";
import { chooseInNavigation } from "./navigation";
import { readSetupLink } from "./setup-link";

// The wizard proposes the timezone of the browser, and the units and the week
// start of its locale: imperial and Sunday for en-US.
test.use({ timezoneId: "Asia/Tokyo", locale: "en-US" });

test("given the built binary on an empty data directory, when the installer opens the setup link of its log and completes the wizard, then the wizard goes on in the language chosen, the admin has the language and the units chosen, and can sign out and log in", async ({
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

  // The step proposes the language of the page and the units of the region
  // of the browser.
  await expect(page.getByLabel("Language")).toHaveValue("en");
  await expect(page.getByLabel("Unit system")).toHaveValue("imperial");
  await page.getByLabel("Language").selectOption({ label: "Français" });
  await page.getByLabel("Unit system").selectOption({ label: "Metric" });
  await page.getByRole("button", { name: "Continue" }).click();

  // The wizard goes on in French at once.
  await expect(
    page.getByRole("heading", {
      level: 2,
      name: "Confirmez votre fuseau horaire",
    }),
  ).toBeVisible();
  await expect(page.getByLabel("Fuseau horaire")).toHaveValue("Asia/Tokyo");
  await page.getByRole("button", { name: "Continuer" }).click();

  await page.getByRole("link", { name: "Ouvrir Verve" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Verve" }),
  ).toBeVisible();

  // The choices of the wizard are the preferences of the admin, with the
  // week start of the browser, and French is the default language of the
  // instance. A select without a stored value would show its default, the
  // empty value.
  await page.goto("/settings/preferences");
  const display = page.getByRole("form", { name: "Affichage" });
  const language = display.getByRole("combobox", { name: "Langue" });
  await expect(language).toHaveValue("fr");
  await expect(
    display.getByRole("combobox", { name: "Système d'unités" }),
  ).toHaveValue("metric");
  await expect(
    page
      .getByRole("form", { name: "Heure" })
      .getByRole("combobox", { name: "Début de la semaine" }),
  ).toHaveValue("sunday");
  // The other tests log in as this admin and read English.
  await language.selectOption("en");
  await display.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByRole("form", { name: "Display" })).toBeVisible();

  await page.goto("/admin/settings");
  const general = page.getByRole("form", { name: "General" });
  const defaultLanguage = general.getByRole("combobox", {
    name: "Default language",
  });
  await expect(defaultLanguage).toHaveValue("fr");
  // The instance goes back to its default language, as the other tests have it.
  await defaultLanguage.selectOption("");
  await general.getByRole("button", { name: "Save" }).click();
  await expect(defaultLanguage).toHaveValue("");

  await chooseInNavigation(page, "Sign out");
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
