import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { initI18n } from "@/i18n";
import { renderRoute } from "@/test/render";
import { admin, fakeAuth, member, server } from "@/test/server";

/** The admin pages, in the order of their navigation, by language. */
const adminArea = {
  en: {
    navigation: "Admin area",
    pages: [
      { name: "Users", path: "/admin/users" },
      { name: "Audit log", path: "/admin/audit" },
      { name: "Failed jobs", path: "/admin/jobs" },
      { name: "Backups", path: "/admin/backups" },
    ],
  },
  fr: {
    navigation: "Espace d'administration",
    pages: [
      { name: "Utilisateurs", path: "/admin/users" },
      { name: "Journal d'audit", path: "/admin/audit" },
      { name: "Tâches en échec", path: "/admin/jobs" },
      { name: "Sauvegardes", path: "/admin/backups" },
    ],
  },
};

/** Opens `path` for `admin`, once the navigation of the admin area shows. */
async function openAdminArea(path: string, navigation = "Admin area") {
  server.use(...fakeAuth({ user: admin, signedIn: true }));
  const rendered = renderRoute(path);
  const nav = await screen.findByRole("navigation", { name: navigation });
  return { ...rendered, nav };
}

describe("admin routes", () => {
  it("given an admin, when opening /admin, then the app goes to /admin/users", async () => {
    const { router } = await openAdminArea("/admin");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Users" }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/admin/users");
  });

  it.each(
    Object.entries(adminArea).map(([lng, { navigation, pages }]) => ({
      lng,
      navigation,
      pages,
    })),
  )(
    "given an admin page in $lng, then its navigation lists the admin pages in order",
    async ({ lng, navigation, pages }) => {
      const i18n = await initI18n();
      await i18n.changeLanguage(lng);

      const { nav } = await openAdminArea("/admin/audit", navigation);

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

  it.each(
    adminArea.en.pages.map(({ name, path }) => ({ path, current: name })),
  )(
    "given $path, then the navigation marks $current as the current page",
    async ({ path, current }) => {
      const { nav } = await openAdminArea(path);

      const marked = within(nav)
        .getAllByRole("link")
        .filter((link) => link.getAttribute("aria-current") === "page");
      expect(marked.map((link) => link.textContent)).toEqual([current]);
    },
  );

  it.each(
    Object.entries(adminArea).flatMap(([lng, { navigation, pages }]) =>
      pages.map(({ name, path }) => ({ lng, navigation, path, heading: name })),
    ),
  )(
    "given an admin, when opening $path in $lng, then the page shows its heading $heading",
    async ({ lng, navigation, path, heading }) => {
      const i18n = await initI18n();
      await i18n.changeLanguage(lng);

      const { router } = await openAdminArea(path, navigation);

      const main = screen.getByRole("main");
      expect(
        await within(main).findByRole("heading", { level: 1, name: heading }),
      ).toBeInTheDocument();
      expect(router.state.location.pathname).toBe(path);
    },
  );

  it("given an admin, when opening a path below /admin that no page has, then the not-found page shows inside the admin layout", async () => {
    const { router } = await openAdminArea("/admin/unknown");

    const main = screen.getByRole("main");
    expect(
      within(main).getByRole("navigation", { name: "Admin area" }),
    ).toBeInTheDocument();
    expect(
      await within(main).findByRole("heading", {
        level: 1,
        name: "Page not found",
      }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/admin/unknown");
  });

  it.each([
    "/admin",
    "/admin/users",
    "/admin/audit",
    "/admin/jobs",
    "/admin/backups",
    "/admin/unknown",
  ])(
    "given a member, when opening %s, then the app shows the not-found page",
    async (path) => {
      server.use(...fakeAuth({ user: member, signedIn: true }));
      const { router } = renderRoute(path);

      expect(
        await screen.findByRole("heading", {
          level: 1,
          name: "Page not found",
        }),
      ).toBeInTheDocument();
      // The not-found page can show before the session is known.
      expect(
        await screen.findByRole("navigation", { name: "Main" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("navigation", { name: "Admin area" }),
      ).not.toBeInTheDocument();
      expect(router.state.location.pathname).toBe(path);
    },
  );
});
