import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { answerWarnings } from "@/test/admin-status";
import { startInLanguage } from "@/test/language";
import { renderRoute } from "@/test/render";
import { currentPages, linkedPages, openSection } from "@/test/sections";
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
      { name: "Settings", path: "/admin/settings" },
    ],
  },
  fr: {
    navigation: "Espace d'administration",
    pages: [
      { name: "Utilisateurs", path: "/admin/users" },
      { name: "Journal d'audit", path: "/admin/audit" },
      { name: "Tâches en échec", path: "/admin/jobs" },
      { name: "Sauvegardes", path: "/admin/backups" },
      { name: "Paramètres", path: "/admin/settings" },
    ],
  },
};

/** Opens `path` for `admin`, once the navigation of the admin area shows. */
function openAdminArea(path: string, navigation = "Admin area") {
  return openSection(admin, path, navigation);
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
      await startInLanguage(lng);

      const { nav } = await openAdminArea("/admin/audit", navigation);

      expect(linkedPages(nav)).toEqual(pages);
    },
  );

  it.each(
    adminArea.en.pages.map(({ name, path }) => ({ path, current: name })),
  )(
    "given $path, then the navigation marks $current as the current page",
    async ({ path, current }) => {
      const { nav } = await openAdminArea(path);

      expect(currentPages(nav)).toEqual([current]);
    },
  );

  it.each(
    Object.entries(adminArea).flatMap(([lng, { navigation, pages }]) =>
      pages.map(({ name, path }) => ({ lng, navigation, path, heading: name })),
    ),
  )(
    "given an admin, when opening $path in $lng, then the page shows its heading $heading",
    async ({ lng, navigation, path, heading }) => {
      await startInLanguage(lng);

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
    "/admin/settings",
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

  describe("configuration warnings", () => {
    /** The warning of a configuration without VERVE_PUBLIC_URL, by language. */
    const publicURLMissing = {
      en: {
        navigation: "Admin area",
        warnings: "Configuration warnings",
        title: "VERVE_PUBLIC_URL is not set",
        action:
          "Secure cookies, OIDC and absolute links depend on it. Set VERVE_PUBLIC_URL to the address users reach Verve at, such as https://verve.example.com, then restart Verve.",
      },
      fr: {
        navigation: "Espace d'administration",
        warnings: "Avertissements de configuration",
        title: "VERVE_PUBLIC_URL n'est pas défini",
        action:
          "Les cookies sécurisés, OIDC et les liens absolus en dépendent. Définissez VERVE_PUBLIC_URL sur l'adresse à laquelle les utilisateurs accèdent à Verve, par exemple https://verve.example.com, puis redémarrez Verve.",
      },
    };

    /** The items of the configuration warnings named `name`, by their text. */
    async function warningItems(name = "Configuration warnings") {
      const warnings = await within(screen.getByRole("main")).findByRole(
        "region",
        { name },
      );
      return {
        warnings,
        items: within(warnings)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      };
    }

    it.each([
      "/admin/users",
      "/admin/audit",
      "/admin/jobs",
      "/admin/backups",
      "/admin/settings",
      "/admin/unknown",
    ])(
      "given an admin and the warning public_url_missing, when opening %s, then the page shows it at its top with what to do",
      async (path) => {
        server.use(answerWarnings("public_url_missing"));

        const { nav } = await openAdminArea(path);

        const { warnings, items } = await warningItems();
        expect(items).toEqual([
          `${publicURLMissing.en.title}${publicURLMissing.en.action}`,
        ]);
        expect(warnings.compareDocumentPosition(nav)).toBe(
          Node.DOCUMENT_POSITION_FOLLOWING,
        );
      },
    );

    it.each(
      Object.entries(publicURLMissing).map(([lng, texts]) => ({
        lng,
        ...texts,
      })),
    )(
      "given an admin in $lng and the warning public_url_missing, then the page translates it from its code",
      async ({ lng, navigation, warnings, title, action }) => {
        await startInLanguage(lng);
        server.use(answerWarnings("public_url_missing"));

        await openAdminArea("/admin/users", navigation);

        const { items } = await warningItems(warnings);
        expect(items).toEqual([`${title}${action}`]);
      },
    );

    it.each([
      {
        lng: "en",
        navigation: "Admin area",
        warnings: "Configuration warnings",
        expected:
          "Configuration warning: smtp_unreachableThis version of the app does not know this warning. The server logs describe it.",
      },
      {
        lng: "fr",
        navigation: "Espace d'administration",
        warnings: "Avertissements de configuration",
        expected:
          "Avertissement de configuration : smtp_unreachableCette version de l'application ne connaît pas cet avertissement. Les journaux du serveur le décrivent.",
      },
    ])(
      "given an admin in $lng and a code that the web app does not know, then the page shows a generic warning that names the code, after the known one",
      async ({ lng, navigation, warnings, expected }) => {
        await startInLanguage(lng);
        server.use(answerWarnings("public_url_missing", "smtp_unreachable"));

        await openAdminArea("/admin/users", navigation);

        const { items } = await warningItems(warnings);
        expect(items).toHaveLength(2);
        expect(items[1]).toBe(expected);
      },
    );

    it("given an admin and no warning, then the page shows no warning", async () => {
      server.use(answerWarnings());

      await openAdminArea("/admin/users");

      expect(
        await screen.findByRole("heading", { level: 1, name: "Users" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("region", { name: "Configuration warnings" }),
      ).not.toBeInTheDocument();
    });
  });
});
