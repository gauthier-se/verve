import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import type { CurrentUser } from "@/api/generated";
import {
  getAdminStatusQueryKey,
  getMetaQueryKey,
} from "@/api/generated/@tanstack/react-query.gen";
import { initI18n } from "@/i18n";
import { adminStatusPath, answerWarnings } from "@/test/admin-status";
import { problemResponse } from "@/test/problem";
import { admin, fakeAuth, member, meta, server } from "@/test/server";
import { renderRoute } from "@/test/render";
import { recordRequests } from "@/test/requests";

/** Opens `path` with a session of `user`. */
function openWithSession(path: string, user: CurrentUser = member) {
  server.use(...fakeAuth({ user, signedIn: true }));
  return renderRoute(path);
}

/** The bottom tab bar of a phone. Tests run without the stylesheet, so it is always in the page. */
function findTabBar() {
  return screen.findByRole("navigation", { name: "Tab bar" });
}

/** The sidebar of a wide screen. Tests run without the stylesheet, so it is always in the page. */
function findSidebar() {
  return screen.findByRole("navigation", { name: "Main" });
}

/** Checks that `first` comes before `second` in the page. */
function expectBefore(first: Element, second: Element) {
  expect(
    first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
}

describe("AppLayout", () => {
  describe("frame", () => {
    it('given the app loads, when /api/v1/meta answers, then the footer shows "Verve <version>"', async () => {
      server.use(
        http.get("/api/v1/meta", () =>
          HttpResponse.json({ ...meta, version: "2.4.0" }),
        ),
      );
      openWithSession("/");

      const footer = await screen.findByRole("contentinfo");
      expect(
        await within(footer).findByText("Verve 2.4.0"),
      ).toBeInTheDocument();
    });

    it("given the app loads, then a header shows the product name linking to the home page and the main area shows the current route", async () => {
      openWithSession("/");

      const header = await screen.findByRole("banner");
      expect(
        within(header).getByRole("link", { name: "Verve" }),
      ).toHaveAttribute("href", "/");
      const main = screen.getByRole("main");
      expect(
        await within(main).findByRole("heading", { level: 1, name: "Verve" }),
      ).toBeInTheDocument();
    });

    it("given /api/v1/meta fails with an error other than a connection failure, then the layout is shown with the product name alone in the footer", async () => {
      server.use(
        http.get("/api/v1/meta", () =>
          problemResponse({
            title: "Internal Server Error",
            status: 500,
            code: "internal",
          }),
        ),
      );
      const { queryClient } = openWithSession("/");

      await waitFor(() => {
        expect(queryClient.getQueryState(getMetaQueryKey())?.status).toBe(
          "error",
        );
      });
      expect(
        await screen.findByRole("heading", { level: 1, name: "Verve" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("contentinfo")).toHaveTextContent(/^Verve$/);
      expect(
        screen.queryByRole("heading", { name: "Verve is starting" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("heading", { name: "Server unreachable" }),
      ).not.toBeInTheDocument();
    });
  });

  describe("tab bar", () => {
    it("given a session on a phone, then the tab bar holds Today and More, each with an icon and a label, and marks Today on the home page", async () => {
      openWithSession("/");

      const tabBar = await findTabBar();
      const tabs = within(tabBar).getAllByRole("listitem");
      expect(tabs.map((tab) => tab.textContent)).toEqual(["Today", "More"]);
      const today = within(tabBar).getByRole("link", { name: "Today" });
      expect(today).toHaveAttribute("href", "/");
      expect(today).toHaveAttribute("aria-current", "page");
      const more = within(tabBar).getByRole("button", { name: "More" });
      for (const tab of [today, more]) {
        // The icon is decoration: the label names the tab.
        expect(tab.querySelector("svg[aria-hidden='true']")).not.toBeNull();
      }
    });

    it("given a session on another page than Today, then the tab bar does not mark Today", async () => {
      openWithSession("/imports");

      const tabBar = await findTabBar();
      expect(
        await screen.findByRole("heading", { level: 1, name: "Imports" }),
      ).toBeInTheDocument();
      expect(
        within(tabBar).getByRole("link", { name: "Today" }),
      ).not.toHaveAttribute("aria-current");
    });

    it("given a session, then the header shows the product name without the navigation or a user menu", async () => {
      openWithSession("/");

      await findTabBar();
      const header = screen.getByRole("banner");
      expect(within(header).queryByRole("navigation")).not.toBeInTheDocument();
      expect(
        within(header)
          .getAllByRole("link")
          .map((link) => link.textContent),
      ).toEqual(["Verve"]);
      expect(within(header).queryByRole("button")).not.toBeInTheDocument();
    });
  });

  describe("sidebar", () => {
    it.each([
      {
        role: "a member",
        user: member,
        links: [
          ["Today", "/"],
          ["Imports", "/imports"],
          ["Settings", "/settings"],
        ],
      },
      {
        role: "an admin",
        user: admin,
        links: [
          ["Today", "/"],
          ["Imports", "/imports"],
          ["Settings", "/settings"],
          ["Administration", "/admin"],
        ],
      },
    ])(
      "given $role on a wide screen, then the sidebar lists the pages in order, then the username above Sign out",
      async ({ user, links }) => {
        openWithSession("/", user);

        const sidebar = await findSidebar();
        expect(
          within(sidebar)
            .getAllByRole("link")
            .map((link) => [link.textContent, link.getAttribute("href")]),
        ).toEqual(links);
        const username = within(sidebar).getByText(user.username);
        const signOut = within(sidebar).getByRole("button", {
          name: "Sign out",
        });
        for (const link of within(sidebar).getAllByRole("link")) {
          expectBefore(link, username);
        }
        expectBefore(username, signOut);
      },
    );

    it.each([
      { path: "/", current: "Today" },
      { path: "/imports", current: "Imports" },
      { path: "/imports/xml", current: "Imports" },
      { path: "/settings/account", current: "Settings" },
      { path: "/settings/tokens", current: "Settings" },
      { path: "/admin/users", current: "Administration" },
    ])(
      "given an admin on $path, then the sidebar marks $current alone as the current page",
      async ({ path, current }) => {
        openWithSession(path, admin);

        const sidebar = await findSidebar();
        await waitFor(() => {
          expect(
            within(sidebar)
              .getAllByRole("link")
              .filter((link) => link.getAttribute("aria-current") === "page")
              .map((link) => link.textContent),
          ).toEqual([current]);
        });
      },
    );

    it("given a session, when the user chooses Settings in the sidebar, then the account settings open", async () => {
      const user = userEvent.setup();
      const { router } = openWithSession("/");

      const sidebar = await findSidebar();
      await user.click(within(sidebar).getByRole("link", { name: "Settings" }));

      expect(
        await screen.findByRole("heading", { level: 1, name: "Account" }),
      ).toBeInTheDocument();
      expect(router.state.location.pathname).toBe("/settings/account");
    });

    it.each([
      {
        lng: "en",
        codes: ["public_url_missing"],
        mark: "1 configuration warning",
        sidebar: "Main",
      },
      {
        lng: "en",
        codes: ["public_url_missing", "smtp_unreachable"],
        mark: "2 configuration warnings",
        sidebar: "Main",
      },
      {
        lng: "fr",
        codes: ["public_url_missing"],
        mark: "1 avertissement de configuration",
        sidebar: "Principale",
      },
      {
        lng: "fr",
        codes: ["public_url_missing", "smtp_unreachable"],
        mark: "2 avertissements de configuration",
        sidebar: "Principale",
      },
    ])(
      "given an admin in $lng and $codes.length warnings, then the Admin link of the sidebar carries a warning mark named $mark",
      async ({ lng, codes, mark, sidebar: name }) => {
        const i18n = await initI18n();
        await i18n.changeLanguage(lng);
        server.use(answerWarnings(...codes));
        openWithSession("/", admin);

        const sidebar = await screen.findByRole("navigation", { name });
        const link = within(sidebar).getByRole("link", {
          name: /^Administration/,
        });
        expect(
          await within(link).findByRole("img", { name: mark }),
        ).toBeInTheDocument();
        expect(link).toHaveAccessibleName(`Administration ${mark}`);
        expect(link).toHaveAttribute("href", "/admin");
      },
    );

    it("given an admin and no warning, then the Admin link of the sidebar carries no mark", async () => {
      server.use(answerWarnings());
      const { queryClient } = openWithSession("/", admin);

      const sidebar = await findSidebar();
      await waitFor(() => {
        expect(
          queryClient.getQueryState(getAdminStatusQueryKey())?.status,
        ).toBe("success");
      });
      const link = within(sidebar).getByRole("link", {
        name: "Administration",
      });
      expect(within(link).queryByRole("img")).not.toBeInTheDocument();
    });
  });

  describe("account", () => {
    it("given a session, then no user menu is left: the username shows in the sidebar and the More menu", async () => {
      const user = userEvent.setup();
      openWithSession("/");

      const sidebar = await findSidebar();
      expect(within(sidebar).getByText("alice")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "alice" }),
      ).not.toBeInTheDocument();

      const tabBar = await findTabBar();
      await user.click(within(tabBar).getByRole("button", { name: "More" }));
      const menu = await screen.findByRole("menu");
      const username = within(menu).getByText("alice");
      expectBefore(
        username,
        within(menu).getByRole("menuitem", { name: "Sign out" }),
      );
    });

    it("given a session, when the user signs out from the sidebar, then the app shows the login page, and a protected route asks to log in again", async () => {
      const user = userEvent.setup();
      const { router } = openWithSession("/");

      const sidebar = await findSidebar();
      await user.click(
        within(sidebar).getByRole("button", { name: "Sign out" }),
      );

      expect(
        await screen.findByRole("heading", { level: 1, name: "Log in" }),
      ).toBeInTheDocument();
      expect(router.state.location.href).toBe("/login");
      expect(screen.queryByRole("navigation")).not.toBeInTheDocument();

      // A cached account would let the protected route through.
      await router.navigate({ to: "/" });

      expect(router.state.location.pathname).toBe("/login");
      expect(router.state.location.search).toEqual({ redirect: "/" });
    });

    it("given the sign out fails, when the user signs out from the sidebar, then the sidebar says so and the app stays on the page", async () => {
      const user = userEvent.setup();
      const { router } = openWithSession("/");
      server.use(http.post("/api/v1/auth/logout", () => HttpResponse.error()));

      const sidebar = await findSidebar();
      await user.click(
        within(sidebar).getByRole("button", { name: "Sign out" }),
      );

      expect(await within(sidebar).findByRole("alert")).toHaveTextContent(
        "Something went wrong. Try again.",
      );
      expect(router.state.location.pathname).toBe("/");
    });
  });

  describe("translations", () => {
    it.each([
      {
        lng: "en",
        tabBar: "Tab bar",
        tabs: ["Today", "More"],
        moreTab: "More",
        sidebar: "Main",
        entries: ["Today", "Imports", "Settings", "Administration"],
        more: ["Imports", "Settings", "Administration", "Sign out"],
        signOut: "Sign out",
      },
      {
        lng: "fr",
        tabBar: "Barre d'onglets",
        tabs: ["Aujourd'hui", "Plus"],
        moreTab: "Plus",
        sidebar: "Principale",
        entries: [
          "Aujourd'hui",
          "Importations",
          "Paramètres",
          "Administration",
        ],
        more: [
          "Importations",
          "Paramètres",
          "Administration",
          "Se déconnecter",
        ],
        signOut: "Se déconnecter",
      },
    ])(
      "given an admin in $lng, then the tab bar, the More menu and the sidebar are translated",
      async ({
        lng,
        tabBar,
        tabs,
        moreTab,
        sidebar,
        entries,
        more,
        signOut,
      }) => {
        const i18n = await initI18n();
        await i18n.changeLanguage(lng);
        const user = userEvent.setup();
        openWithSession("/", admin);

        const bar = await screen.findByRole("navigation", { name: tabBar });
        expect(
          within(bar)
            .getAllByRole("listitem")
            .map((tab) => tab.textContent),
        ).toEqual(tabs);
        const side = screen.getByRole("navigation", { name: sidebar });
        expect(
          within(side)
            .getAllByRole("link")
            .map((link) => link.textContent),
        ).toEqual(entries);
        expect(
          within(side).getByRole("button", { name: signOut }),
        ).toBeInTheDocument();

        await user.click(within(bar).getByRole("button", { name: moreTab }));

        const menu = await screen.findByRole("menu");
        expect(
          within(menu)
            .getAllByRole("menuitem")
            .map((item) => item.textContent),
        ).toEqual(more);
      },
    );
  });

  describe("pages without a session", () => {
    it.each([
      { path: "/login", heading: "Log in", auth: { user: member } },
      // Without an account, the instance asks for its setup.
      { path: "/setup", heading: "Set up Verve", auth: {} },
      { path: "/invite", heading: "Join Verve", auth: { user: member } },
      {
        path: "/reset-password",
        heading: "Reset your password",
        auth: { user: member },
      },
    ])(
      "given $path, then it shows neither the tab bar nor the sidebar, and the footer stays visible",
      async ({ path, heading, auth }) => {
        server.use(...fakeAuth(auth));
        renderRoute(path);

        expect(
          await screen.findByRole("heading", { level: 1, name: heading }),
        ).toBeInTheDocument();
        const footer = screen.getByRole("contentinfo");
        expect(
          await within(footer).findByText("Verve 1.0.0"),
        ).toBeInTheDocument();
        expect(screen.getByRole("banner")).toBeInTheDocument();
        expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
        expect(
          screen.queryByRole("button", { name: /^More/ }),
        ).not.toBeInTheDocument();
        expect(
          screen.queryByRole("button", { name: "Sign out" }),
        ).not.toBeInTheDocument();
      },
    );
  });

  describe("status of the instance", () => {
    it("given an admin and a warning, when they open an admin page, then the marks and the banner read one request", async () => {
      const requests = recordRequests();
      server.use(answerWarnings("public_url_missing"));
      openWithSession("/admin/users", admin);

      expect(
        await screen.findByRole("region", { name: "Configuration warnings" }),
      ).toBeInTheDocument();
      expect(
        await screen.findAllByRole("img", { name: "1 configuration warning" }),
      ).not.toHaveLength(0);
      expect(requests.filter((path) => path === adminStatusPath)).toHaveLength(
        1,
      );
    });

    it.each(["/", "/imports", "/settings/account"])(
      "given a member, when they open %s, then the app never calls the status of the instance",
      async (path) => {
        const requests = recordRequests();
        openWithSession(path);

        await findSidebar();
        // The import banner queries the imports on every page of a session.
        await waitFor(() => {
          expect(requests).toContain("/api/v1/imports");
        });
        expect(requests).not.toContain(adminStatusPath);
      },
    );
  });
});
