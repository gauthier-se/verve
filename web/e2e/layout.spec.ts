// The functions passed to page.evaluate run in the browser.
/// <reference lib="dom" />

import type { Locator, Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { fakeBodyMassPriorities, fakeBodyMassType } from "./metrics";
import {
  currentSession,
  fakeAdminSession,
  fakeAdminStatus,
  fakeEditablePreferences,
  fakeHeartRate,
  fakeImports,
  fakePreferences,
  fakeProfile,
} from "./session";

// The narrowest screen that every page supports.
test.use({ viewport: { width: 360, height: 740 } });

/** The smallest width and height of a touch target, in CSS pixels. */
const minTouchTarget = 44;

async function expectNoHorizontalScroll(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

/** A running import of the faked session, which shows the import banner. */
const runningImport = {
  id: 1,
  origin: "native",
  status: "running",
  client: { name: "Verve for iOS", version: "1.0.0" },
  createdAt: "2026-11-11T11:58:00Z",
  startedAt: "2026-11-11T11:58:02Z",
  report: {
    total: {
      received: 1_234_567,
      inserted: 1_234_567,
      updated: 0,
      duplicates: 0,
      blocked: 0,
      invalid: 0,
      unsupported: 0,
      suspicious: 0,
      warnings: 0,
      deleted: 0,
      notFound: 0,
    },
  },
};

/** The bounding box of `target`, which must be visible. */
async function visibleBounds(target: Locator) {
  const bounds = await target.boundingBox();
  if (bounds === null) {
    throw new Error("the element is not visible");
  }
  return bounds;
}

/**
 * Waits until the animations of `target` end, such as the zoom of a dialog or
 * a menu as it opens, which scales its controls until it ends.
 */
async function waitForAnimations(target: Locator) {
  await target.evaluate((element) =>
    Promise.all(element.getAnimations().map((animation) => animation.finished)),
  );
}

/**
 * Checks that `table` scrolls on its own: its container scrolls sideways, and
 * the table is wider than it.
 */
async function expectScrollsOnItsOwn(table: Locator) {
  const scroll = await table.evaluate((element) => {
    const container = element.parentElement;
    return {
      overflowX: container ? getComputedStyle(container).overflowX : "",
      scrollWidth: container?.scrollWidth ?? 0,
      clientWidth: container?.clientWidth ?? 0,
    };
  });
  expect(scroll.overflowX).toBe("auto");
  expect(scroll.scrollWidth).toBeGreaterThan(scroll.clientWidth);
}

async function expectTouchTarget(target: Locator) {
  const box = await target.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(minTouchTarget);
  expect(box?.height).toBeGreaterThanOrEqual(minTouchTarget);
}

test("given a phone screen, when the login page loads, then it fits without horizontal scroll and its controls are touch targets", async ({
  page,
}) => {
  await page.goto("/login");
  await expect(
    page.getByRole("heading", { level: 1, name: "Log in" }),
  ).toBeVisible();

  await expectNoHorizontalScroll(page);
  await expectTouchTarget(page.getByRole("link", { name: "Verve" }));
  await expectTouchTarget(page.getByLabel("Username or email"));
  await expectTouchTarget(page.getByLabel("Password"));
  await expectTouchTarget(page.getByRole("button", { name: "Log in" }));
});

/** The tab bar of a phone. */
function tabBar(page: Page) {
  return page.getByRole("navigation", { name: "Tab bar" });
}

/** The sidebar of a wide screen. */
function sidebar(page: Page) {
  return page.getByRole("navigation", { name: "Main" });
}

/** The height of the viewport of `page`, in CSS pixels. */
function viewportHeight(page: Page) {
  const size = page.viewportSize();
  if (size === null) {
    throw new Error("the page has no viewport");
  }
  return size.height;
}

test("given a phone screen and a session, when a protected page loads, then the tab bar at the bottom of the screen and the More menu are made of touch targets, and the shell fits without horizontal scroll", async ({
  page,
}) => {
  // The session is faked, so that the test passes whether the setup test has
  // created the admin or not. A long username checks that the More menu
  // cannot push the page wider.
  const username = "an-admin-with-a-username-longer-than-a-phone-screen";
  await fakePreferences(page);
  await fakeImports(page, [runningImport]);
  // A warning puts its mark on More and on the Admin entry.
  await fakeAdminStatus(page, "public_url_missing");
  await page.route("/api/v1/auth/me", (route) =>
    route.fulfill({
      json: { id: 1, username, role: "admin", timezone: "Europe/Paris" },
    }),
  );

  await page.goto("/");
  const tabs = tabBar(page);
  const today = tabs.getByRole("link", { name: "Today" });
  const more = tabs.getByRole("button", { name: /^More/ });
  await expect(today).toBeVisible();
  await expect(
    more.getByRole("img", { name: "1 configuration warning" }),
  ).toBeVisible();

  await expectNoHorizontalScroll(page);
  await expect(sidebar(page)).toBeHidden();
  await expect(page.getByRole("banner").getByRole("navigation")).toHaveCount(0);
  await expectTouchTarget(page.getByRole("link", { name: "Verve" }));
  const tabBarBox = await visibleBounds(tabs);
  expect(tabBarBox.y + tabBarBox.height).toBe(viewportHeight(page));
  await expectTouchTarget(today);
  await expect(today).toHaveAttribute("aria-current", "page");
  await expectTouchTarget(more);
  const banner = page.getByRole("region", { name: "Import in progress" });
  await expect(banner).toBeVisible();
  await expectTouchTarget(banner.getByRole("link", { name: "View imports" }));

  await more.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await waitForAnimations(menu);
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Imports",
    "Settings",
    /^Administration/,
    "Sign out",
  ]);
  await expect(menu.getByText(username)).toBeVisible();
  for (const item of await menu.getByRole("menuitem").all()) {
    await expectTouchTarget(item);
  }
  await expectNoHorizontalScroll(page);
  // The menu opens above the tab bar.
  const menuBox = await visibleBounds(menu);
  expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(tabBarBox.y);

  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
});

test("given a phone in standalone mode with a bottom safe area, when a long page loads, then the tabs stay above the safe area, and the end of the page scrolls above the tab bar", async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "only Chromium emulates the safe area of a screen, through the Chrome DevTools Protocol",
  );
  const inset = 34;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { bottom: inset, bottomMax: inset },
  });
  await fakeAdminSession(page);

  await page.goto("/");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { level: 1, name: "Verve" }),
  ).toBeVisible();
  // Safari gives a page its safe area only with viewport-fit=cover, which
  // the emulation of Chromium does not need.
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    "content",
    /(^|,)\s*viewport-fit=cover\s*(,|$)/,
  );
  // A page longer than the screen, as Today will be.
  await main.evaluate((element) => {
    element.style.minHeight = "3000px";
  });

  const tabs = tabBar(page);
  const today = tabs.getByRole("link", { name: "Today" });
  const height = viewportHeight(page);
  let tabBarBox = await visibleBounds(tabs);
  expect(tabBarBox.y + tabBarBox.height).toBe(height);
  const todayBox = await visibleBounds(today);
  expect(todayBox.y + todayBox.height).toBeLessThanOrEqual(height - inset);
  await expectTouchTarget(today);

  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
  });

  tabBarBox = await visibleBounds(tabs);
  expect(tabBarBox.y + tabBarBox.height).toBe(height);
  const footerBox = await visibleBounds(page.getByRole("contentinfo"));
  expect(footerBox.y + footerBox.height).toBeLessThanOrEqual(tabBarBox.y);
  await expectNoHorizontalScroll(page);
});

test("given a phone screen and a user without a timezone, when a protected page loads, then the timezone dialog fits without horizontal scroll and its controls are touch targets", async ({
  page,
}) => {
  await fakePreferences(page);
  await fakeImports(page);
  await fakeAdminStatus(page);
  await page.route("/api/v1/auth/me", (route) =>
    route.fulfill({
      json: { id: 1, username: "admin", role: "admin", timezone: null },
    }),
  );

  await page.goto("/");
  const dialog = page.getByRole("dialog", { name: "Confirm your timezone" });
  await expect(dialog).toBeVisible();
  await waitForAnimations(dialog);

  await expectNoHorizontalScroll(page);
  await expectTouchTarget(dialog.getByLabel("Timezone"));
  await expectTouchTarget(dialog.getByRole("button", { name: "Not now" }));
  await expectTouchTarget(dialog.getByRole("button", { name: "Confirm" }));
});

test("given a phone screen and tokens, when the tokens page loads, then the page fits without horizontal scroll, the table scrolls on its own and the creation dialog fits, also once it shows the token", async ({
  page,
}) => {
  await fakePreferences(page);
  await fakeImports(page);
  await fakeAdminStatus(page);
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
  // A long name checks that a cell cannot push the page wider.
  const name = "an-automation-with-a-name-longer-than-a-phone-screen";
  const token = {
    id: 1,
    name,
    scopes: ["ingest", "read"],
    prefix: "vrv_7Tq2",
    createdAt: "2026-10-01T09:00:00Z",
    lastUsedAt: "2026-11-10T08:30:00Z",
    expiresAt: "2027-10-01T09:00:00Z",
  };
  await page.route("/api/v1/account/tokens", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 201,
          json: {
            ...token,
            id: 2,
            token: "vrv_3fK9Qm7Lp2Xw8Rt4Vy6Bn1Cz5Dh0Gj3Ks9Ue2Fa7Ho4",
          },
        })
      : route.fulfill({ json: { items: [token] } }),
  );

  await page.goto("/settings/tokens");
  const table = page.getByRole("table", { name: "API tokens" });
  await expect(table.getByText(name)).toBeVisible();

  await expectNoHorizontalScroll(page);
  await expectScrollsOnItsOwn(table);
  await expectTouchTarget(page.getByRole("button", { name: "Create token" }));

  await page.getByRole("button", { name: "Create token" }).click();
  const dialog = page.getByRole("dialog", { name: "Create a token" });
  await expect(dialog).toBeVisible();
  await waitForAnimations(dialog);
  await expectNoHorizontalScroll(page);
  await expectTouchTarget(dialog.getByLabel("Name"));
  await expectTouchTarget(dialog.getByRole("button", { name: "Create" }));

  await dialog.getByLabel("Name").fill("iPhone");
  await dialog.getByRole("button", { name: "Create" }).click();
  const created = page.getByRole("dialog", { name: "Token created" });
  await expect(created).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectTouchTarget(created.getByLabel("Token"));
  await expectTouchTarget(created.getByRole("button", { name: "Copy token" }));
  await expectTouchTarget(created.getByLabel("URL"));
  await expectTouchTarget(created.getByLabel("Header value"));
});

/** The settings pages, in the order of their navigation. */
const settingsPages = [
  "Account",
  "Preferences",
  "Sessions",
  "Security activity",
  "API tokens",
  "Sources",
  "Source priorities",
  "Block rules",
  "Health Auto Export",
];

test("given a phone screen, when a settings page loads, then its navigation is a menu at the top of the page that opens with the keyboard and lists the settings pages, and the page fits without horizontal scroll", async ({
  page,
}) => {
  await fakeAdminSession(page);
  // The menu leads to the preferences page, which loads these too.
  await fakeProfile(page);
  await fakeHeartRate(page);

  await page.goto("/settings/account");
  const main = page.getByRole("main");
  const navigation = main.getByRole("navigation", { name: "Settings" });
  const trigger = navigation.getByRole("button", { name: "Account" });
  const heading = main.getByRole("heading", { level: 1, name: "Account" });
  await expect(trigger).toBeVisible();
  await expect(heading).toBeVisible();
  // The side list of wide screens is in the page, hidden.
  await expect(
    navigation.getByRole("link", { includeHidden: true }),
  ).toHaveCount(settingsPages.length);
  await expect(navigation.getByRole("link")).toHaveCount(0);
  const triggerBox = await visibleBounds(trigger);
  expect(triggerBox.y + triggerBox.height).toBeLessThanOrEqual(
    (await visibleBounds(heading)).y,
  );
  await expectNoHorizontalScroll(page);
  await expectTouchTarget(trigger);

  await trigger.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await waitForAnimations(menu);
  await expect(menu.getByRole("menuitem")).toHaveText(settingsPages);
  await expectNoHorizontalScroll(page);
  for (const item of await menu.getByRole("menuitem").all()) {
    await expectTouchTarget(item);
  }

  await expect(menu.getByRole("menuitem", { name: "Account" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  // The menu moves the focus after the key press.
  await expect(
    menu.getByRole("menuitem", { name: "Preferences" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    main.getByRole("heading", { level: 1, name: "Preferences" }),
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/settings/preferences");
  await expect(
    navigation.getByRole("button", { name: "Preferences" }),
  ).toBeVisible();
});

test("given a phone screen, when the preferences page loads, then it fits without horizontal scroll, its controls are touch targets, and a saved language and theme apply at once", async ({
  page,
}) => {
  await fakeAdminSession(page);
  // Registered last, it answers before the preferences of the session.
  await fakeEditablePreferences(page);
  await fakeProfile(page);
  await fakeHeartRate(page);

  await page.goto("/settings/preferences");
  const main = page.getByRole("main");
  const display = main.getByRole("form", { name: "Display" });
  await expect(
    main.getByRole("heading", { level: 1, name: "Preferences" }),
  ).toBeVisible();
  await expect(display).toBeVisible();
  for (const name of ["Profile", "Display", "Time", "Heart rate", "Goals"]) {
    await expect(main.getByRole("form", { name })).toBeVisible();
  }
  // The longest texts of the Heart rate section, once its values load.
  await expect(
    main.getByRole("button", { name: "Use 191 bpm as the maximum" }),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);
  for (const control of await main
    .getByRole("form")
    .locator("select, input, button")
    .all()) {
    await expectTouchTarget(control);
  }

  // The longest preview of a unit.
  await display
    .getByRole("combobox", { name: "Weight", exact: true })
    .selectOption({ label: "st and lb" });
  await expect(
    display.getByText("11 st 5.6 lb", { exact: true }),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);

  await display
    .getByRole("combobox", { name: "Language", exact: true })
    .selectOption({ label: "Français" });
  await display
    .getByRole("combobox", { name: "Theme", exact: true })
    .selectOption({ label: "Dark" });
  await display.getByRole("button", { name: "Save" }).click();

  await expect(
    main.getByRole("heading", { level: 1, name: "Préférences" }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
  await expect(
    main.getByRole("form", { name: "Affichage" }).getByRole("status"),
  ).toHaveText("Préférences d'affichage enregistrées.");
  await expect(
    main.getByRole("button", { name: "Utiliser 191 bpm comme maximum" }),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("given a phone screen and sessions, when the sessions page loads, then the page fits without horizontal scroll, the table scrolls on its own with the current session highlighted, and the confirmations fit", async ({
  page,
}) => {
  await fakeAdminSession(page);
  // A long IPv6 address and an unknown session check that a cell cannot push
  // the page wider, nor the longest title its confirmation.
  const clientIp = "2001:db8:85a3:1234:5678:8a2e:370:7334";
  const sessions = [
    { ...currentSession, clientIp },
    {
      id: "Hc7pR3sYw1KdT6vE",
      browser: "Safari",
      device: "iPhone",
      clientIp: "198.51.100.7",
      method: "password",
      lastSeenAt: "2026-11-10T08:30:00Z",
      current: false,
    },
    {
      id: "Zb5nG8uLq2XjM4aF",
      method: "password",
      lastSeenAt: "2026-10-02T16:05:00Z",
      current: false,
    },
  ];
  // The last route registered for a URL answers it.
  await page.route("/api/v1/account/sessions", (route) =>
    route.fulfill({ json: { items: sessions } }),
  );

  await page.goto("/settings/sessions");
  const table = page.getByRole("table", { name: "Sessions" });
  await expect(table.getByText(clientIp)).toBeVisible();

  await expectNoHorizontalScroll(page);
  await expectScrollsOnItsOwn(table);
  // The row of the current session has a background of its own, beside its
  // label. No pointer hovers a row yet.
  const [currentBackground, otherBackground] = await Promise.all(
    [1, 2].map((index) =>
      table
        .getByRole("row")
        .nth(index)
        .evaluate((row) => getComputedStyle(row).backgroundColor),
    ),
  );
  expect(currentBackground).not.toBe("rgba(0, 0, 0, 0)");
  expect(currentBackground).not.toBe(otherBackground);
  await expectTouchTarget(
    page.getByRole("button", { name: "Sign out other sessions" }),
  );
  await expectTouchTarget(
    page.getByRole("button", { name: "Revoke the current session" }),
  );

  for (const action of [
    "Revoke the session of an unknown browser on an unknown device",
    "Sign out other sessions",
  ]) {
    await page.getByRole("button", { name: action }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await waitForAnimations(dialog);
    await expectNoHorizontalScroll(page);
    for (const button of await dialog.getByRole("button").all()) {
      await expectTouchTarget(button);
    }
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
  }
});

test("given a phone screen and users, when the users page loads, then the page fits without horizontal scroll, the table scrolls on its own and the invite dialog fits, also once it shows the link", async ({
  page,
}) => {
  await fakeAdminSession(page);
  // A long email checks that a cell cannot push the page wider.
  const email =
    "an-account-with-an-email-longer-than-a-phone-screen@example.com";
  const users = [
    {
      id: 2,
      username: "alice",
      email,
      role: "member",
      status: "deleting",
      createdAt: "2026-10-01T09:00:00Z",
      lastLoginAt: "2026-11-10T08:30:00Z",
      activeTokens: 2,
      samples: 1_234_567,
      storageBytes: 219_753_000,
      lastIngestions: {
        xml: "2026-11-01T18:00:00Z",
        hae: "2026-11-11T07:00:00Z",
      },
    },
    {
      id: 1,
      username: "admin",
      role: "admin",
      status: "active",
      createdAt: "2026-09-01T08:00:00Z",
      activeTokens: 0,
      samples: 0,
      storageBytes: 0,
      lastIngestions: {},
    },
  ];
  await page.route(
    (url) => url.pathname === "/api/v1/admin/users",
    (route) => route.fulfill({ json: { items: users } }),
  );
  // A link given as a path, as without VERVE_PUBLIC_URL.
  await page.route("/api/v1/admin/invitations", (route) =>
    route.fulfill({
      status: 201,
      json: {
        id: 1,
        username: "erin",
        role: "member",
        expiresAt: "2026-11-14T12:00:00Z",
        link: "/invite#Xk3vT9qLm2Rw7Yp4Hn8Bc1Zs6Df0Gj5Ka3Ue9Wo2Qi7",
      },
    }),
  );

  await page.goto("/admin/users");
  const table = page.getByRole("table", { name: "Users" });
  await expect(table.getByText(email)).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Configuration warnings" }),
  ).toBeVisible();

  await expectNoHorizontalScroll(page);
  await expectScrollsOnItsOwn(table);
  const invite = page.getByRole("button", { name: "Invite user" });
  await expectTouchTarget(invite);

  await invite.click();
  const dialog = page.getByRole("dialog", { name: "Invite a user" });
  await expect(dialog).toBeVisible();
  await waitForAnimations(dialog);
  await expectNoHorizontalScroll(page);
  await expectTouchTarget(dialog.getByLabel("Username"));
  await expectTouchTarget(dialog.getByLabel("Email (optional)"));
  for (const role of [/^Member/, /^Admin/]) {
    // The label around the radio button is its touch target.
    await expectTouchTarget(
      dialog
        .locator("label")
        .filter({ has: page.getByRole("radio", { name: role }) }),
    );
  }
  await expectTouchTarget(dialog.getByRole("button", { name: "Cancel" }));
  await expectTouchTarget(
    dialog.getByRole("button", { name: "Create invitation" }),
  );

  await dialog.getByLabel("Username").fill("erin");
  await dialog.getByRole("button", { name: "Create invitation" }).click();
  const created = page.getByRole("dialog", { name: "Invitation created" });
  await expect(created).toBeVisible();
  await expect(created.getByLabel("Invitation link")).toHaveValue(
    new URL("/invite#Xk3vT9qLm2Rw7Yp4Hn8Bc1Zs6Df0Gj5Ka3Ue9Wo2Qi7", page.url())
      .href,
  );
  await expectNoHorizontalScroll(page);
  await expectTouchTarget(created.getByLabel("Invitation link"));
  await expectTouchTarget(created.getByRole("button", { name: "Copy link" }));
  await expectTouchTarget(created.getByRole("button", { name: "Done" }));
});

test("given a phone screen and audit events, when the audit log loads with filters, then the page fits without horizontal scroll, the table scrolls on its own and the filters are touch targets", async ({
  page,
}) => {
  await fakeAdminSession(page);
  // A long username checks that a cell or an option of a filter cannot push
  // the page wider.
  const username = "a-user-with-a-username-longer-than-a-phone-screen";
  const user = { id: 2, username, deleted: false };
  await page.route(
    (url) => url.pathname === "/api/v1/admin/users",
    (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: 2,
              username,
              email: "member@example.com",
              role: "member",
              status: "active",
              createdAt: "2026-10-01T09:00:00Z",
              activeTokens: 0,
              samples: 0,
              storageBytes: 0,
              lastIngestions: {},
            },
          ],
        },
      }),
  );
  await page.route(
    (url) => url.pathname === "/api/v1/admin/audit",
    (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: 2,
              type: "auth.login_failed",
              occurredAt: "2026-11-06T07:00:00Z",
              lastAt: "2026-11-06T07:09:30Z",
              count: 22,
              subject: user,
              clientIp: "2001:db8:85a3::8a2e:370:7334",
              payload: { attempted: username },
            },
            {
              id: 1,
              type: "user.disabled",
              occurredAt: "2026-11-05T17:00:00Z",
              lastAt: "2026-11-05T17:00:00Z",
              count: 1,
              actor: { id: 1, username: "admin", deleted: false },
              subject: user,
              clientIp: "192.0.2.20",
              payload: {},
            },
          ],
        },
      }),
  );

  await page.goto("/admin/audit?subject=2&from=2026-11-01&to=2026-11-07");
  const table = page.getByRole("table", { name: "Audit log" });
  await expect(table.getByText("Failed login")).toBeVisible();
  const filters = page.getByRole("search", { name: "Filters" });
  await expect(filters.getByRole("combobox", { name: "Subject" })).toHaveValue(
    "2",
  );

  await expectNoHorizontalScroll(page);
  await expectScrollsOnItsOwn(table);
  for (const name of ["Type", "Actor", "Subject"]) {
    await expectTouchTarget(filters.getByRole("combobox", { name }));
  }
  for (const label of ["First day", "Last day"]) {
    await expectTouchTarget(filters.getByLabel(label, { exact: true }));
  }
  await expectTouchTarget(
    filters.getByRole("button", { name: "Clear filters" }),
  );
});

test("given a phone screen and failed jobs with a long error, when the failed jobs page loads, then the page fits without horizontal scroll, the table scrolls on its own and its more button is a touch target", async ({
  page,
}) => {
  await fakeAdminSession(page);
  // An error of 1,000 characters, the most that a job keeps, without a space
  // to wrap at, checks that a cell cannot push the page wider.
  const longError =
    `open inbox file: ${"/var/lib/verve/inbox/".repeat(60)}`.slice(0, 1000);
  await page.route(
    (url) => url.pathname === "/api/v1/admin/jobs",
    (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: 2,
              kind: "backup.run",
              status: "failed",
              attempts: 1,
              createdAt: "2026-11-10T02:00:00Z",
              finishedAt: "2026-11-10T02:00:04Z",
              lastError: "write archive: no space left on device",
            },
            {
              id: 1,
              kind: "cleanup.inbox",
              status: "failed",
              attempts: 3,
              createdAt: "2026-11-09T03:00:00Z",
              finishedAt: "2026-11-09T03:20:00Z",
              lastError: longError,
            },
          ],
          nextCursor: "1",
        },
      }),
  );

  await page.goto("/admin/jobs");
  const table = page.getByRole("table", { name: "Failed jobs" });
  await expect(table.getByText("Scheduled backup")).toBeVisible();
  await expect(table.getByText(longError)).toBeVisible();

  await expectNoHorizontalScroll(page);
  await expectScrollsOnItsOwn(table);
  await expectTouchTarget(page.getByRole("button", { name: "Show more jobs" }));
});

test("given a phone screen and backups, when the backups page loads, then the page fits without horizontal scroll, the list scrolls on its own and its controls are touch targets", async ({
  page,
}) => {
  await fakeAdminSession(page);
  await page.route(
    (url) => url.pathname === "/api/v1/admin/backups",
    (route) =>
      route.fulfill({
        json: {
          items: [
            {
              name: "verve-0.4.0-20261111T140305Z-manual.tar.zst",
              createdAt: "2026-11-11T14:03:05Z",
              reason: "manual",
              size: 219_812_345,
            },
            {
              name: "verve-0.4.0-20261110T093000Z-pre-migration.tar.zst",
              createdAt: "2026-11-10T09:30:00Z",
              reason: "pre-migration",
              size: 1_250_000,
            },
          ],
          nextRun: "2026-11-12T02:00:00Z",
        },
      }),
  );

  await page.goto("/admin/backups");
  const table = page.getByRole("table", { name: "Backups" });
  await expect(table.getByText("Before a migration")).toBeVisible();

  await expectNoHorizontalScroll(page);
  await expectScrollsOnItsOwn(table);
  await expectTouchTarget(page.getByRole("button", { name: "Back up now" }));
  await expectTouchTarget(
    page.getByRole("link", { name: "Off-site copies with Docker" }),
  );
  await expectTouchTarget(
    page.getByRole("link", { name: "Off-site copies with the binary" }),
  );
});

test("given a phone screen and no public URL, when the instance settings page loads, then the page fits without horizontal scroll and its controls are touch targets", async ({
  page,
}) => {
  await fakeAdminSession(page);
  await page.route(
    (url) => url.pathname === "/api/v1/admin/settings",
    (route) =>
      route.fulfill({
        json: {
          groups: [
            {
              key: "general",
              settings: [
                { key: "public_url", value: null, origin: "default" },
                { key: "default_language", value: "en", origin: "default" },
              ],
            },
          ],
        },
      }),
  );

  await page.goto("/admin/settings");
  const general = page.getByRole("form", { name: "General" });
  await expect(general.getByPlaceholder("Not set")).toBeVisible();

  await expectNoHorizontalScroll(page);
  await expectTouchTarget(general.getByRole("textbox", { name: "Public URL" }));
  await expectTouchTarget(
    general.getByRole("combobox", { name: "Default language" }),
  );
  await expectTouchTarget(general.getByRole("button", { name: "Save" }));
});

test("given a phone screen and sources, when the sources page loads, then the page fits without horizontal scroll, the table scrolls on its own, and the menu of a source and its dialogs fit with touch targets", async ({
  page,
}) => {
  await fakeAdminSession(page);
  // Long names check that a cell or the title of a dialog cannot push the
  // page wider.
  const displayName = "a-source-with-a-display-name-longer-than-a-phone-screen";
  const source = {
    id: 1,
    displayName,
    name: "a-source-received-with-a-name-longer-than-a-phone-screen",
    deviceModel: "Watch",
    kind: "watch",
    kindSetByUser: false,
    firstSeenAt: "2026-11-10T08:00:00Z",
    lastSeenAt: "2026-11-11T07:00:00Z",
    sampleCount: 4_812_345,
    mergedInto: null,
  };
  await page.route("/api/v1/sources", (route) =>
    route.fulfill({ json: { items: [source] } }),
  );
  await page.route("/api/v1/sources/1", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({ json: { ...source, ...body, kindSetByUser: true } });
  });

  await page.goto("/settings/sources");
  const table = page.getByRole("table", { name: "Sources" });
  await expect(table.getByText(displayName)).toBeVisible();

  await expectNoHorizontalScroll(page);
  await expectScrollsOnItsOwn(table);
  const actions = table.getByRole("button", {
    name: `Actions for ${displayName}`,
  });
  await expectTouchTarget(actions);

  for (const action of ["Rename", "Change kind"]) {
    await actions.click();
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await waitForAnimations(menu);
    await expectNoHorizontalScroll(page);
    for (const item of await menu.getByRole("menuitem").all()) {
      await expectTouchTarget(item);
    }
    await menu.getByRole("menuitem", { name: action }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await waitForAnimations(dialog);
    await expectNoHorizontalScroll(page);
    for (const button of await dialog.getByRole("button").all()) {
      if (await button.isVisible()) {
        await expectTouchTarget(button);
      }
    }
    if (action === "Rename") {
      await expectTouchTarget(dialog.getByLabel("Name"));
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();
    } else {
      const kind = dialog.getByLabel("Kind");
      await expectTouchTarget(kind);
      await kind.selectOption({ label: "Ring" });
      await dialog.getByRole("button", { name: "Change kind" }).click();
      await expect(dialog).toBeHidden();
    }
  }
  await expect(table.getByRole("cell", { name: "Ring" })).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("given a phone screen and sources, when the user selects two of them to merge them and deletes the data of one, then the boxes are touch targets and the dialogs fit with touch targets", async ({
  page,
}) => {
  await fakeAdminSession(page);
  // Long names check that a target or a summary cannot push the page wider.
  const source = {
    id: 1,
    displayName: "a-source-with-a-display-name-longer-than-a-phone-screen",
    name: "a-source-with-a-display-name-longer-than-a-phone-screen",
    deviceModel: "Watch",
    kind: "watch",
    kindSetByUser: false,
    firstSeenAt: "2026-11-10T08:00:00Z",
    lastSeenAt: "2026-11-11T07:00:00Z",
    sampleCount: 4_812_345,
    mergedInto: null,
  };
  const other = {
    ...source,
    id: 2,
    displayName:
      "another-source-with-a-display-name-longer-than-a-phone-screen",
    name: "another-source-with-a-display-name-longer-than-a-phone-screen",
  };
  await page.route("/api/v1/sources", (route) =>
    route.fulfill({ json: { items: [source, other] } }),
  );
  await page.route("/api/v1/data/delete/preview", (route) =>
    route.fulfill({
      json: {
        samples: 1_284,
        workouts: 3,
        period: { start: "2019-03-04T07:00:00Z", end: "2021-06-01T07:00:00Z" },
      },
    }),
  );

  await page.goto("/settings/sources");
  const table = page.getByRole("table", { name: "Sources" });
  for (const { displayName } of [source, other]) {
    const box = table.getByRole("checkbox", { name: `Select ${displayName}` });
    await expectTouchTarget(box.locator(".."));
    await box.check();
  }
  await expectNoHorizontalScroll(page);
  await expectTouchTarget(page.getByRole("button", { name: "Merge sources" }));

  await page.getByRole("button", { name: "Merge sources" }).click();
  let dialog = page.getByRole("dialog", { name: "Merge sources" });
  await expect(dialog).toBeVisible();
  await waitForAnimations(dialog);
  await dialog.getByRole("radio").first().check();
  await expectNoHorizontalScroll(page);
  for (const radio of await dialog.getByRole("radio").all()) {
    await expectTouchTarget(radio.locator(".."));
  }
  for (const button of await dialog.getByRole("button").all()) {
    if (await button.isVisible()) {
      await expectTouchTarget(button);
    }
  }
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  await table
    .getByRole("button", { name: `Actions for ${source.displayName}` })
    .click();
  await page.getByRole("menuitem", { name: "Delete data" }).click();
  dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText(/^Delete 1,284 samples and 3 workouts/),
  ).toBeVisible();
  await waitForAnimations(dialog);
  await expectNoHorizontalScroll(page);
  await expectTouchTarget(
    dialog
      .getByRole("checkbox", { name: /^Block from future imports/ })
      .locator(".."),
  );
  for (const button of await dialog.getByRole("button").all()) {
    if (await button.isVisible()) {
      await expectTouchTarget(button);
    }
  }
});

test("given a phone screen and no source, when the sources page loads, then it fits without horizontal scroll and its link to the imports is a touch target", async ({
  page,
}) => {
  await fakeAdminSession(page);
  await page.route("/api/v1/sources", (route) =>
    route.fulfill({ json: { items: [] } }),
  );

  await page.goto("/settings/sources");
  const empty = page.getByRole("region", { name: "No sources yet" });
  await expect(empty).toBeVisible();

  await expectNoHorizontalScroll(page);
  await expectTouchTarget(empty.getByRole("link", { name: "Go to imports" }));
});

test("given a phone screen and the priorities of a type, when its editor loads, then the page fits without horizontal scroll and the controls of each source and of the page are touch targets", async ({
  page,
}) => {
  await fakeAdminSession(page);
  // A long name checks that a source cannot push the page wider.
  const name = "a-scale-with-a-display-name-longer-than-a-phone-screen";
  await fakeBodyMassPriorities(page, {
    order: [
      { id: 4, displayName: name, kind: "scale" },
      { id: 3, displayName: "Health", kind: "manual" },
    ],
    ignored: [{ id: 2, displayName: "Alex's iPhone", kind: "phone" }],
    combine: false,
  });

  await page.goto("/settings/priorities/body_mass");
  const order = page.getByRole("list", { name: "Sources in order" });
  await expect(order.getByRole("listitem")).toHaveCount(2);

  await expectNoHorizontalScroll(page);
  await expectTouchTarget(order.getByRole("button", { name: `Move ${name}` }));
  await expectTouchTarget(
    order.getByRole("button", { name: `Ignore ${name}` }),
  );
  await expectTouchTarget(
    page
      .getByRole("list", { name: "Ignored sources" })
      .getByRole("button", { name: "Use Alex's iPhone again" }),
  );
  await expectTouchTarget(page.getByRole("button", { name: "Save" }));
  await expectTouchTarget(page.getByRole("button", { name: "Undo changes" }));
});

test("given a phone screen and no data, when the source priorities page loads, then it fits without horizontal scroll and its link to the imports is a touch target", async ({
  page,
}) => {
  await fakeAdminSession(page);
  await page.route("/api/v1/metrics", (route) =>
    route.fulfill({ json: { items: [] } }),
  );

  await page.goto("/settings/priorities");
  const empty = page.getByRole("region", { name: "No data yet" });
  await expect(empty).toBeVisible();

  await expectNoHorizontalScroll(page);
  await expectTouchTarget(empty.getByRole("link", { name: "Go to imports" }));
});

test("given a phone screen and block rules, when the block rules page loads, then the page fits without horizontal scroll, the table scrolls on its own, and the removal and the creation fit with touch targets", async ({
  page,
}) => {
  await fakeAdminSession(page);
  await fakeBodyMassType(page);
  // Long names check that a target or a dialog cannot push the page wider.
  const source = {
    id: 1,
    displayName: "a-source-with-a-display-name-longer-than-a-phone-screen",
  };
  await page.route(
    (url) => url.pathname === "/api/v1/block-rules",
    (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: 2,
              level: "sourceAndType",
              source,
              type: "body_mass",
              from: "2018-12-31T23:00:00Z",
              to: "2021-12-31T23:00:00Z",
              origin: "manual",
              blocked: 1_284,
              createdAt: "2026-11-10T23:30:00Z",
            },
            {
              id: 1,
              level: "record",
              source,
              record: {
                kind: "sample",
                type: "body_mass",
                start: "2026-11-03T07:00:00Z",
                end: "2026-11-03T07:00:00Z",
                value: 150,
              },
              origin: "deletion",
              blocked: 2,
              createdAt: "2026-11-03T09:00:00Z",
            },
          ],
          nextCursor: "2",
        },
      }),
  );
  await page.route("/api/v1/sources", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            ...source,
            name: source.displayName,
            deviceModel: "",
            kind: "app",
            kindSetByUser: false,
            firstSeenAt: "2018-12-31T23:30:00Z",
            lastSeenAt: "2021-12-31T22:30:00Z",
            sampleCount: 1_284,
            mergedInto: null,
          },
        ],
      },
    }),
  );
  await page.route("/api/v1/data/delete/preview", (route) =>
    route.fulfill({
      json: {
        samples: 1_284,
        workouts: 3,
        period: { start: "2019-03-04T07:00:00Z", end: "2021-06-01T07:00:00Z" },
      },
    }),
  );

  await page.goto("/settings/block-rules");
  const table = page.getByRole("table", { name: "Block rules" });
  await expect(table.getByText("Sample: Weight")).toBeVisible();

  await expectNoHorizontalScroll(page);
  await expectScrollsOnItsOwn(table);
  await expectTouchTarget(page.getByRole("button", { name: "Create a rule" }));
  await expectTouchTarget(page.getByRole("button", { name: "Show more" }));
  const remove = table.getByRole("button", {
    name: `Remove the rule on Weight from ${source.displayName}`,
  });
  await expectTouchTarget(remove);

  await remove.click();
  let dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await waitForAnimations(dialog);
  await expectNoHorizontalScroll(page);
  for (const button of await dialog.getByRole("button").all()) {
    await expectTouchTarget(button);
  }
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "Create a rule" }).click();
  dialog = page.getByRole("dialog", { name: "Create a block rule" });
  await expect(dialog).toBeVisible();
  await waitForAnimations(dialog);
  await dialog
    .getByRole("combobox", { name: "Source" })
    .selectOption({ label: source.displayName });
  await expect(
    dialog.getByText(/^Deletes 1,284 samples and 3 workouts/),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);
  for (const field of [
    dialog.getByRole("combobox", { name: "Source" }),
    dialog.getByRole("combobox", { name: "Type of data" }),
    dialog.getByLabel("First day"),
    dialog.getByLabel("Last day"),
    dialog
      .getByRole("checkbox", { name: /^Also delete the existing data/ })
      .locator(".."),
  ]) {
    await expectTouchTarget(field);
  }
  for (const button of await dialog.getByRole("button").all()) {
    if (await button.isVisible()) {
      await expectTouchTarget(button);
    }
  }
});

test("given a phone screen and no block rule, when the block rules page loads, then it fits without horizontal scroll and its create button is a touch target", async ({
  page,
}) => {
  await fakeAdminSession(page);
  await fakeBodyMassType(page);
  await page.route(
    (url) => url.pathname === "/api/v1/block-rules",
    (route) => route.fulfill({ json: { items: [] } }),
  );

  await page.goto("/settings/block-rules");
  const empty = page.getByRole("region", { name: "No block rules yet" });
  await expect(empty).toBeVisible();

  await expectNoHorizontalScroll(page);
  await expectTouchTarget(empty.getByRole("button", { name: "Create a rule" }));
});

test.describe("phone in landscape", () => {
  test.use({ viewport: { width: 844, height: 390 } });

  test("given a phone in landscape with safe areas on its sides, when a page loads, then the header, the sidebar and the page keep clear of them", async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== "chromium",
      "only Chromium emulates the safe area of a screen, through the Chrome DevTools Protocol",
    );
    const inset = 47;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", {
      insets: { left: inset, leftMax: inset, right: inset, rightMax: inset },
    });
    await fakeAdminSession(page);

    await page.goto("/");
    const main = page.getByRole("main");
    await expect(
      main.getByRole("heading", { level: 1, name: "Verve" }),
    ).toBeVisible();

    const width = 844;
    const brandBox = await visibleBounds(
      page.getByRole("banner").getByRole("link", { name: "Verve" }),
    );
    expect(brandBox.x).toBeGreaterThanOrEqual(inset);
    expect((await visibleBounds(sidebar(page))).x).toBeGreaterThanOrEqual(
      inset,
    );
    const mainBox = await visibleBounds(main);
    expect(mainBox.x + mainBox.width).toBeLessThanOrEqual(width - inset);
    await expectNoHorizontalScroll(page);
  });
});

test.describe("tablet screen", () => {
  test.use({ viewport: { width: 800, height: 1024 } });

  test("given a tablet screen, when a settings page loads, then the sidebar shows beside the page, and the settings navigation is a menu at the top of a page that keeps the width of a phone at least", async ({
    page,
  }) => {
    await fakeAdminSession(page);

    await page.goto("/settings/account");
    const main = page.getByRole("main");
    const navigation = main.getByRole("navigation", { name: "Settings" });
    const heading = main.getByRole("heading", { level: 1, name: "Account" });
    await expect(heading).toBeVisible();
    await expect(sidebar(page)).toBeVisible();
    await expect(tabBar(page)).toBeHidden();
    await expect(
      navigation.getByRole("button", { name: "Account" }),
    ).toBeVisible();
    await expect(navigation.getByRole("link")).toHaveCount(0);
    const sidebarBox = await visibleBounds(sidebar(page));
    const headingBox = await visibleBounds(heading);
    expect(sidebarBox.x + sidebarBox.width).toBeLessThanOrEqual(headingBox.x);
    expect((await visibleBounds(main)).width).toBeGreaterThanOrEqual(360);
    await expectNoHorizontalScroll(page);
  });
});

test.describe("wide screen", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("given a wide screen and a session, when a page below Settings loads, then the sidebar beside the page lists the entries with their marks, marks Settings, and shows the username above Sign out, without the tab bar", async ({
    page,
  }) => {
    await fakeAdminSession(page);

    await page.goto("/settings/sessions");
    const main = page.getByRole("main");
    const heading = main.getByRole("heading", { level: 1, name: "Sessions" });
    await expect(heading).toBeVisible();
    const side = sidebar(page);
    await expect(side.getByRole("link")).toHaveText([
      "Today",
      "Imports",
      "Settings",
      /^Administration/,
    ]);
    for (const link of await side.getByRole("link").all()) {
      await expect(link).toBeVisible();
      await expectTouchTarget(link);
    }
    await expect(side.getByRole("link", { name: "Settings" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(
      side
        .getByRole("link", { name: /^Administration/ })
        .getByRole("img", { name: "1 configuration warning" }),
    ).toBeVisible();
    await expect(side.getByText("admin", { exact: true })).toBeVisible();
    await expectTouchTarget(side.getByRole("button", { name: "Sign out" }));
    await expect(tabBar(page)).toBeHidden();
    const sidebarBox = await visibleBounds(side);
    expect(sidebarBox.x + sidebarBox.width).toBeLessThanOrEqual(
      (await visibleBounds(main)).x,
    );
    await expectNoHorizontalScroll(page);
  });

  test("given a wide screen, when a settings page loads, then its navigation is a side list next to the page", async ({
    page,
  }) => {
    await fakeAdminSession(page);

    await page.goto("/settings/account");
    const main = page.getByRole("main");
    const navigation = main.getByRole("navigation", { name: "Settings" });
    const heading = main.getByRole("heading", { level: 1, name: "Account" });
    await expect(heading).toBeVisible();
    await expect(navigation.getByRole("link")).toHaveText(settingsPages);
    for (const link of await navigation.getByRole("link").all()) {
      await expect(link).toBeVisible();
    }
    await expect(navigation.getByRole("button")).toBeHidden();
    const navigationBox = await visibleBounds(navigation);
    expect(navigationBox.x + navigationBox.width).toBeLessThanOrEqual(
      (await visibleBounds(heading)).x,
    );
    await expectNoHorizontalScroll(page);
  });
});
