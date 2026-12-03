import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { initI18n } from "@/i18n";
import { renderRoute } from "@/test/render";
import { fakeAuth, member, server } from "@/test/server";
import { fakeTokens, iPhoneToken } from "@/test/tokens";

/** The pages of the settings, in the order of their navigation, by language. */
const settings = {
  en: {
    navigation: "Settings",
    pages: [
      { name: "Account", path: "/settings/account" },
      { name: "Sessions", path: "/settings/sessions" },
      { name: "Security activity", path: "/settings/security" },
      { name: "API tokens", path: "/settings/tokens" },
      { name: "Sources", path: "/settings/sources" },
      { name: "Source priorities", path: "/settings/priorities" },
      { name: "Block rules", path: "/settings/block-rules" },
      { name: "Health Auto Export", path: "/settings/health-auto-export" },
    ],
  },
  fr: {
    navigation: "Paramètres",
    pages: [
      { name: "Compte", path: "/settings/account" },
      { name: "Sessions", path: "/settings/sessions" },
      { name: "Activité de sécurité", path: "/settings/security" },
      { name: "Jetons d'API", path: "/settings/tokens" },
      { name: "Sources", path: "/settings/sources" },
      { name: "Priorités des sources", path: "/settings/priorities" },
      { name: "Règles de blocage", path: "/settings/block-rules" },
      { name: "Health Auto Export", path: "/settings/health-auto-export" },
    ],
  },
};

/** Opens `path` for `member`, once the settings navigation shows. */
async function openSettings(path: string, navigation = "Settings") {
  server.use(...fakeAuth({ user: member, signedIn: true }));
  const rendered = renderRoute(path);
  const nav = await screen.findByRole("navigation", { name: navigation });
  return { ...rendered, nav };
}

describe("settings layout", () => {
  it("given /settings, then the app goes to /settings/account", async () => {
    const { router } = await openSettings("/settings");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Account" }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/settings/account");
  });

  it.each(
    Object.entries(settings).map(([lng, { navigation, pages }]) => ({
      lng,
      navigation,
      pages,
    })),
  )(
    "given any settings page in $lng, then its navigation lists the settings pages in order",
    async ({ lng, navigation, pages }) => {
      const i18n = await initI18n();
      await i18n.changeLanguage(lng);

      const { nav } = await openSettings("/settings/sessions", navigation);

      expect(
        within(nav)
          .getAllByRole("link")
          .map((link) => ({
            name: link.textContent,
            path: link.getAttribute("href"),
          })),
      ).toEqual(pages);
    },
  );

  it.each([
    ...settings.en.pages.map(({ name, path }) => ({ path, current: name })),
    { path: "/settings/priorities/body_mass", current: "Source priorities" },
  ])(
    "given $path, then the navigation marks $current as the current page",
    async ({ path, current }) => {
      fakeTokens();
      const { nav } = await openSettings(path);

      const marked = within(nav)
        .getAllByRole("link")
        .filter((link) => link.getAttribute("aria-current") === "page");
      expect(marked.map((link) => link.textContent)).toEqual([current]);
    },
  );

  it.each(
    Object.entries(settings).flatMap(([lng, { navigation, pages }]) =>
      pages
        .filter(({ path }) => path !== "/settings/tokens")
        .map(({ name, path }) => ({ lng, navigation, path, heading: name })),
    ),
  )(
    "given $path in $lng, then the page shows its heading $heading",
    async ({ lng, navigation, path, heading }) => {
      const i18n = await initI18n();
      await i18n.changeLanguage(lng);

      const { router } = await openSettings(path, navigation);

      const main = screen.getByRole("main");
      expect(
        await within(main).findByRole("heading", { level: 1, name: heading }),
      ).toBeInTheDocument();
      expect(router.state.location.pathname).toBe(path);
    },
  );

  it("given the tokens page, then it shows its tokens inside the settings layout at the same path", async () => {
    fakeTokens([iPhoneToken]);
    const { router } = await openSettings("/settings/tokens");

    const main = screen.getByRole("main");
    expect(
      within(main).getByRole("navigation", { name: "Settings" }),
    ).toBeInTheDocument();
    expect(
      await within(main).findByRole("heading", {
        level: 1,
        name: "API tokens",
      }),
    ).toBeInTheDocument();
    const table = await within(main).findByRole("table", {
      name: "API tokens",
    });
    expect(within(table).getByText("iPhone")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/settings/tokens");
  });

  it("given a path below the settings that no page has, then the not-found page shows inside the settings layout", async () => {
    const { router } = await openSettings("/settings/priorities/body_mass");

    const main = screen.getByRole("main");
    expect(
      within(main).getByRole("navigation", { name: "Settings" }),
    ).toBeInTheDocument();
    expect(
      await within(main).findByRole("heading", {
        level: 1,
        name: "Page not found",
      }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(
      "/settings/priorities/body_mass",
    );
  });
});
