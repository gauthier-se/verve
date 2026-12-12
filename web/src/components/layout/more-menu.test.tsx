import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import type { CurrentUser } from "@/api/generated";
import { getAdminStatusQueryKey } from "@/api/generated/@tanstack/react-query.gen";
import { answerWarnings } from "@/test/admin-status";
import { admin, fakeAuth, member, server } from "@/test/server";
import { renderRoute } from "@/test/render";

/** Opens `path` with a session of `user`. */
function openWithSession(path: string, user: CurrentUser = member) {
  server.use(...fakeAuth({ user, signedIn: true }));
  return renderRoute(path);
}

/** The More tab of the tab bar. Tests run without the stylesheet, so it is always in the page. */
async function findMore(name: string | RegExp = "More") {
  const tabBar = await screen.findByRole("navigation", { name: "Tab bar" });
  return within(tabBar).getByRole("button", { name });
}

describe("MoreMenu", () => {
  it.each([
    {
      role: "a member",
      user: member,
      items: [
        ["Imports", "/imports"],
        ["Settings", "/settings"],
        ["Sign out", null],
      ],
    },
    {
      role: "an admin",
      user: admin,
      items: [
        ["Imports", "/imports"],
        ["Settings", "/settings"],
        ["Administration", "/admin"],
        ["Sign out", null],
      ],
    },
  ])(
    "given $role, when they open More with the keyboard, then the menu lists the entries without a tab, then Sign out, and Escape closes it and gives the focus back to More",
    async ({ user: account, items }) => {
      const user = userEvent.setup();
      openWithSession("/", account);
      const more = await findMore();

      more.focus();
      await user.keyboard("{Enter}");

      const menu = await screen.findByRole("menu");
      expect(more).toHaveAttribute("aria-expanded", "true");
      expect(
        within(menu)
          .getAllByRole("menuitem")
          .map((item) => [item.textContent, item.getAttribute("href")]),
      ).toEqual(items);
      await waitFor(() => {
        expect(
          within(menu).getByRole("menuitem", { name: "Imports" }),
        ).toHaveFocus();
      });

      await user.keyboard("{Escape}");

      await waitFor(() => {
        expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      });
      expect(more).toHaveFocus();
      expect(more).toHaveAttribute("aria-expanded", "false");
    },
  );

  it("given the menu open, when the user moves to Settings with the arrow keys and presses Enter, then the account settings open and the menu closes", async () => {
    const user = userEvent.setup();
    const { router } = openWithSession("/");
    const more = await findMore();

    more.focus();
    await user.keyboard("{Enter}");
    const menu = await screen.findByRole("menu");
    await waitFor(() => {
      expect(
        within(menu).getByRole("menuitem", { name: "Imports" }),
      ).toHaveFocus();
    });
    await user.keyboard("{ArrowDown}");
    await waitFor(() => {
      expect(
        within(menu).getByRole("menuitem", { name: "Settings" }),
      ).toHaveFocus();
    });
    await user.keyboard("{Enter}");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Account" }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/settings/account");
    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });
  });

  it("given a page of an entry of More, then the More tab looks and reads as holding the current page, and the menu marks the entry as the current page", async () => {
    const user = userEvent.setup();
    openWithSession("/settings/tokens");
    const more = await findMore();

    await waitFor(() => {
      expect(more).toHaveAttribute("data-status", "active");
    });
    expect(more).toHaveAttribute("aria-current", "true");
    await user.click(more);

    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .filter((item) => item.getAttribute("aria-current") === "page")
        .map((item) => item.textContent),
    ).toEqual(["Settings"]);
  });

  it("given Today, then the More tab neither looks nor reads as current", async () => {
    openWithSession("/");
    const more = await findMore();

    expect(
      await screen.findByRole("heading", { level: 1, name: "Verve" }),
    ).toBeInTheDocument();
    expect(more).not.toHaveAttribute("data-status");
    expect(more).not.toHaveAttribute("aria-current");
  });

  it("given an admin and a warning, then the More tab and the Admin entry of its menu carry the warning mark", async () => {
    const user = userEvent.setup();
    server.use(answerWarnings("public_url_missing"));
    openWithSession("/", admin);

    const more = await findMore(/^More/);
    expect(
      await within(more).findByRole("img", { name: "1 configuration warning" }),
    ).toBeInTheDocument();
    expect(more).toHaveAccessibleName("More 1 configuration warning");

    await user.click(more);

    const menu = await screen.findByRole("menu");
    const adminItem = within(menu).getByRole("menuitem", {
      name: /^Administration/,
    });
    expect(
      within(adminItem).getByRole("img", { name: "1 configuration warning" }),
    ).toBeInTheDocument();
    expect(adminItem).toHaveAccessibleName(
      "Administration 1 configuration warning",
    );
  });

  it("given an admin and no warning, then neither the More tab nor the Admin entry carries a mark", async () => {
    const user = userEvent.setup();
    server.use(answerWarnings());
    const { queryClient } = openWithSession("/", admin);

    const more = await findMore();
    await waitFor(() => {
      expect(queryClient.getQueryState(getAdminStatusQueryKey())?.status).toBe(
        "success",
      );
    });
    expect(within(more).queryByRole("img")).not.toBeInTheDocument();
    expect(more).toHaveAccessibleName("More");

    await user.click(more);

    const menu = await screen.findByRole("menu");
    const adminItem = within(menu).getByRole("menuitem", {
      name: "Administration",
    });
    expect(within(adminItem).queryByRole("img")).not.toBeInTheDocument();
  });

  it("given a member, then the More tab carries no mark, and the menu has no Admin entry", async () => {
    const user = userEvent.setup();
    openWithSession("/");

    const more = await findMore();
    expect(within(more).queryByRole("img")).not.toBeInTheDocument();

    await user.click(more);

    const menu = await screen.findByRole("menu");
    expect(
      within(menu).queryByRole("menuitem", { name: /^Administration/ }),
    ).not.toBeInTheDocument();
  });

  it("given a session, when the user signs out from More, then the app shows the login page, and a protected route asks to log in again", async () => {
    const user = userEvent.setup();
    const { router } = openWithSession("/");

    await user.click(await findMore());
    await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));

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

  it("given the sign out fails, when the user signs out from More, then the menu says so and the app stays on the page", async () => {
    const user = userEvent.setup();
    const { router } = openWithSession("/");
    server.use(http.post("/api/v1/auth/logout", () => HttpResponse.error()));

    await user.click(await findMore());
    await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));

    const menu = screen.getByRole("menu");
    expect(await within(menu).findByRole("alert")).toHaveTextContent(
      "Something went wrong. Try again.",
    );
    expect(router.state.location.pathname).toBe("/");
  });
});
