import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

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

describe("AppLayout", () => {
  it('given the app loads, when /api/v1/meta answers, then the footer shows "Verve <version>"', async () => {
    server.use(
      ...fakeAuth({ user: member, signedIn: true }),
      http.get("/api/v1/meta", () =>
        HttpResponse.json({ ...meta, version: "2.4.0" }),
      ),
    );

    renderRoute("/");

    const footer = await screen.findByRole("contentinfo");
    expect(await within(footer).findByText("Verve 2.4.0")).toBeInTheDocument();
  });

  it("given the app loads, then a header shows the product name linking to the home page and the main area shows the current route", async () => {
    server.use(...fakeAuth({ user: member, signedIn: true }));
    renderRoute("/");

    const header = await screen.findByRole("banner");
    expect(within(header).getByRole("link", { name: "Verve" })).toHaveAttribute(
      "href",
      "/",
    );
    const main = screen.getByRole("main");
    expect(
      await within(main).findByRole("heading", { level: 1, name: "Verve" }),
    ).toBeInTheDocument();
  });

  it("given /api/v1/meta fails with an error other than a connection failure, then the layout is shown with the product name alone in the footer", async () => {
    server.use(
      ...fakeAuth({ user: member, signedIn: true }),
      http.get("/api/v1/meta", () =>
        problemResponse({
          title: "Internal Server Error",
          status: 500,
          code: "internal",
        }),
      ),
    );

    const { queryClient } = renderRoute("/");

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

  it("given a public page, then the header shows neither the navigation nor a user menu, and the footer stays visible", async () => {
    renderRoute("/login");

    const footer = await screen.findByRole("contentinfo");
    expect(await within(footer).findByText("Verve 1.0.0")).toBeInTheDocument();
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: member.username }),
    ).not.toBeInTheDocument();
  });

  it("given a session, then the header shows the navigation and a user menu named after the account", async () => {
    server.use(...fakeAuth({ user: member, signedIn: true }));
    renderRoute("/");

    const header = await screen.findByRole("banner");
    const navigation = await within(header).findByRole("navigation", {
      name: "Main",
    });
    expect(
      within(navigation).getByRole("link", { name: "Home" }),
    ).toHaveAttribute("href", "/");
    expect(
      within(header).getByRole("button", { name: "alice" }),
    ).toBeInTheDocument();
  });

  it.each([
    { lng: "en", settings: "Settings", logout: "Log out" },
    { lng: "fr", settings: "Paramètres", logout: "Se déconnecter" },
  ])(
    "given a session in $lng, when the user opens the user menu, then it shows the account, a link to the settings and an item to log out",
    async ({ lng, settings, logout }) => {
      const i18n = await initI18n();
      await i18n.changeLanguage(lng);
      const user = userEvent.setup();
      server.use(...fakeAuth({ user: member, signedIn: true }));
      renderRoute("/");

      await user.click(await screen.findByRole("button", { name: "alice" }));

      const menu = await screen.findByRole("menu");
      expect(menu).toHaveTextContent("alice@example.com");
      expect(
        within(menu)
          .getAllByRole("menuitem")
          .map((item) => item.textContent),
      ).toEqual([settings, logout]);
      expect(
        within(menu).getByRole("menuitem", { name: settings }),
      ).toHaveAttribute("href", "/settings");
    },
  );

  it("given a session, when the user chooses Settings in the user menu, then the account settings open", async () => {
    const user = userEvent.setup();
    server.use(...fakeAuth({ user: member, signedIn: true }));
    const { router } = renderRoute("/");

    await user.click(await screen.findByRole("button", { name: "alice" }));
    await user.click(await screen.findByRole("menuitem", { name: "Settings" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Account" }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/settings/account");
  });

  it("given a session, when the user logs out from the user menu, then the app shows the login page, and a protected route asks to log in again", async () => {
    const user = userEvent.setup();
    server.use(...fakeAuth({ user: member, signedIn: true }));
    const { router } = renderRoute("/");

    await user.click(await screen.findByRole("button", { name: "alice" }));
    await user.click(await screen.findByRole("menuitem", { name: "Log out" }));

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

  it("given the logout fails, when the user logs out from the user menu, then the menu says so and the app stays on the page", async () => {
    const user = userEvent.setup();
    server.use(...fakeAuth({ user: member, signedIn: true }));
    server.use(http.post("/api/v1/auth/logout", () => HttpResponse.error()));
    const { router } = renderRoute("/");

    await user.click(await screen.findByRole("button", { name: "alice" }));
    await user.click(await screen.findByRole("menuitem", { name: "Log out" }));

    const menu = screen.getByRole("menu");
    expect(await within(menu).findByRole("alert")).toHaveTextContent(
      "Something went wrong. Try again.",
    );
    expect(router.state.location.pathname).toBe("/");
  });

  it("given an admin, then the navigation shows the admin section", async () => {
    server.use(...fakeAuth({ user: admin, signedIn: true }));
    renderRoute("/");

    const section = await screen.findByRole("navigation", {
      name: "Administration",
    });
    expect(
      within(section).getByRole("link", { name: "Administration" }),
    ).toHaveAttribute("href", "/admin");
  });

  it("given a member, then the navigation does not show the admin section", async () => {
    server.use(...fakeAuth({ user: member, signedIn: true }));
    renderRoute("/");

    expect(
      await screen.findByRole("navigation", { name: "Main" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("navigation", { name: "Administration" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Administration" }),
    ).not.toBeInTheDocument();
  });

  it.each([
    {
      lng: "en",
      codes: ["public_url_missing"],
      mark: "1 configuration warning",
    },
    {
      lng: "en",
      codes: ["public_url_missing", "smtp_unreachable"],
      mark: "2 configuration warnings",
    },
    {
      lng: "fr",
      codes: ["public_url_missing"],
      mark: "1 avertissement de configuration",
    },
    {
      lng: "fr",
      codes: ["public_url_missing", "smtp_unreachable"],
      mark: "2 avertissements de configuration",
    },
  ])(
    "given an admin in $lng and $codes.length warnings, then the Admin link carries a warning mark named $mark",
    async ({ lng, codes, mark }) => {
      const i18n = await initI18n();
      await i18n.changeLanguage(lng);
      server.use(
        ...fakeAuth({ user: admin, signedIn: true }),
        answerWarnings(...codes),
      );
      renderRoute("/");

      const section = await screen.findByRole("navigation", {
        name: "Administration",
      });
      const link = within(section).getByRole("link");
      expect(
        await within(link).findByRole("img", { name: mark }),
      ).toBeInTheDocument();
      expect(link).toHaveAccessibleName(`Administration ${mark}`);
      expect(link).toHaveAttribute("href", "/admin");
    },
  );

  it("given an admin and no warning, then the Admin link carries no mark", async () => {
    server.use(...fakeAuth({ user: admin, signedIn: true }), answerWarnings());
    const { queryClient } = renderRoute("/");

    const section = await screen.findByRole("navigation", {
      name: "Administration",
    });
    await waitFor(() => {
      expect(queryClient.getQueryState(getAdminStatusQueryKey())?.status).toBe(
        "success",
      );
    });
    const link = within(section).getByRole("link");
    expect(within(link).queryByRole("img")).not.toBeInTheDocument();
    expect(link).toHaveAccessibleName("Administration");
  });

  it("given an admin and a warning, when they open an admin page, then the mark and the banner read one request", async () => {
    const requests = recordRequests();
    server.use(
      ...fakeAuth({ user: admin, signedIn: true }),
      answerWarnings("public_url_missing"),
    );
    renderRoute("/admin/users");

    expect(
      await screen.findByRole("region", { name: "Configuration warnings" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("img", { name: "1 configuration warning" }),
    ).toBeInTheDocument();
    expect(requests.filter((path) => path === adminStatusPath)).toHaveLength(1);
  });

  it.each(["/", "/imports", "/settings/account"])(
    "given a member, when they open %s, then the app never calls the status of the instance",
    async (path) => {
      const requests = recordRequests();
      server.use(...fakeAuth({ user: member, signedIn: true }));
      renderRoute(path);

      expect(
        await screen.findByRole("navigation", { name: "Main" }),
      ).toBeInTheDocument();
      // The import banner queries the imports on every page of a session.
      await waitFor(() => {
        expect(requests).toContain("/api/v1/imports");
      });
      expect(requests).not.toContain(adminStatusPath);
    },
  );
});
