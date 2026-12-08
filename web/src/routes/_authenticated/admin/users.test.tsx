import type { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";

import type { AdminUser, CurrentUser } from "@/api/generated";
import { getCurrentUserQueryKey } from "@/api/generated/@tanstack/react-query.gen";
import { initI18n } from "@/i18n";
import { rejection } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { admin, fakeAuth, server } from "@/test/server";
import {
  adminUser,
  adminUsersPath,
  alice,
  allUsers,
  carol,
  dave,
  fakeAdminUsers,
  fakeInvitations,
  fakeUserActions,
  invitationToken,
  resetToken,
} from "@/test/users";

/**
 * Opens the users page for `account`, once it shows its heading, `heading`.
 */
async function openUsersPage(account: CurrentUser = admin, heading = "Users") {
  server.use(...fakeAuth({ user: account, signedIn: true }));
  const rendered = renderRoute("/admin/users");
  await screen.findByRole("heading", { level: 1, name: heading });
  return rendered;
}

/**
 * The rows of the table of users named `name`, without its header, once it
 * shows.
 */
async function userRows(name = "Users") {
  const table = await screen.findByRole("table", { name });
  return within(table).getAllByRole("row").slice(1);
}

/** The row of the user named `username` in the table named `name`. */
async function findUserRow(username: string, name = "Users") {
  const row = (await userRows(name)).find(
    (candidate) => within(candidate).queryByText(username) !== null,
  );
  if (row === undefined) {
    throw new Error(`no row for the user ${username}`);
  }
  return row;
}

/** The usernames of the rows of the table of users, in their order. */
async function listedUsernames() {
  return (await userRows()).map((row) => cellTexts(row)[0]);
}

/** Moves the focus with Tab until it reaches `target`. */
async function tabTo(user: UserEvent, target: HTMLElement) {
  for (let i = 0; i < 30 && document.activeElement !== target; i++) {
    await user.tab();
  }
  expect(target).toHaveFocus();
}

/** `text` with each run of whitespace, no-break spaces included, as a space. */
function normalize(text: string | null) {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/**
 * The texts of the cells of `row`, in the order of the columns, without the
 * cell of its actions. A cell that lists items, as the last imports do, gives
 * the texts of its items.
 */
function cellTexts(row: HTMLElement) {
  return within(row)
    .getAllByRole("cell")
    .filter((cell) => within(cell).queryByRole("button") === null)
    .map((cell) => {
      const items = within(cell).queryAllByRole("listitem");
      return items.length === 0
        ? normalize(cell.textContent)
        : items.map((item) => normalize(item.textContent));
    });
}

/**
 * Opens the actions menu of the row of `username`, named `label`, in the
 * table named `table`, and returns the menu.
 */
async function openActions(
  user: UserEvent,
  username: string,
  label = `Actions for ${username}`,
  table = "Users",
) {
  const row = await findUserRow(username, table);
  await user.click(within(row).getByRole("button", { name: label }));
  return screen.findByRole("menu", { name: label });
}

/** The names of the items of `menu`, in their order. */
function itemNames(menu: HTMLElement) {
  return within(menu)
    .getAllByRole("menuitem")
    .map((item) => item.textContent);
}

/** Chooses the action `name` in the menu of the row of `username`. */
async function chooseAction(user: UserEvent, username: string, name: string) {
  const menu = await openActions(user, username);
  await user.click(within(menu).getByRole("menuitem", { name }));
}

/** Waits until no dialog is open. */
async function dialogsClosed() {
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
}

/** Everything that the query cache of the app holds. */
function queryCacheContents(queryClient: QueryClient) {
  return JSON.stringify(
    queryClient
      .getQueryCache()
      .getAll()
      .map((query) => query.state),
  );
}

/** Everything that the mutation cache of the app holds. */
function mutationCacheContents(queryClient: QueryClient) {
  return JSON.stringify(
    queryClient
      .getMutationCache()
      .getAll()
      .map((mutation) => mutation.state),
  );
}

/** Everything that the storages of the browser hold. */
function storageContents() {
  const entries = (storage: Storage) =>
    Array.from({ length: storage.length }, (_, index) => {
      const key = storage.key(index) ?? "";
      return [key, storage.getItem(key)];
    });
  return JSON.stringify({
    local: entries(localStorage),
    session: entries(sessionStorage),
  });
}

/**
 * Creates a password reset link for alice from the users page, and returns
 * the dialog that shows it.
 */
async function createResetLink(user: UserEvent) {
  await chooseAction(user, "alice", "Create password reset link");
  const dialog = await screen.findByRole("dialog", {
    name: "Create a password reset link for alice?",
  });
  await user.click(within(dialog).getByRole("button", { name: "Create link" }));
  return screen.findByRole("dialog", { name: "Password reset link created" });
}

/**
 * Opens the deletion of the account of `username`, whose dialog is named
 * `title`, and returns the dialog and its confirmation field.
 */
async function openDeletion(
  user: UserEvent,
  username: string,
  title = `Delete ${username}?`,
) {
  await chooseAction(user, username, "Delete account");
  const dialog = await screen.findByRole("alertdialog", { name: title });
  return {
    dialog,
    confirmation: within(dialog).getByRole("textbox", {
      name: `Type ${username} to confirm`,
    }),
    submit: within(dialog).getByRole("button", { name: "Delete account" }),
  };
}

/** dave, as an admin. */
const daveAdmin: AdminUser = { ...dave, role: "admin" };

describe("users page", () => {
  describe("table", () => {
    it("given users, then the table lists them in the order of the API, newest first, with a column for each metadata", async () => {
      fakeAdminUsers();
      await openUsersPage();

      const table = await screen.findByRole("table", { name: "Users" });
      expect(
        within(table)
          .getAllByRole("columnheader")
          .map((header) => header.textContent),
      ).toEqual([
        "Username",
        "Email",
        "Role",
        "Status",
        "Created",
        "Last login",
        "Samples",
        "Storage used",
        "Active tokens",
        "Last imports",
        "Actions",
      ]);
      expect((await userRows()).map((row) => cellTexts(row)[0])).toEqual([
        "dave",
        "carol",
        "alice",
        "admin",
      ]);
    });

    it("given users, then each row shows the username, email, translated role and status, creation date, last login, samples, approximate storage, active tokens and the last import of each origin, translated, with the dates in the timezone of the admin", async () => {
      fakeAdminUsers();
      await openUsersPage();

      expect(cellTexts(await findUserRow("alice"))).toEqual([
        "alice",
        "alice@example.com",
        "Member",
        "Disabled",
        "Oct 1, 2026",
        "Nov 10, 2026, 9:30 AM",
        "1,234,567",
        "about 219.8 MB",
        "2",
        [
          "Apple Health export: Nov 1, 2026, 7:00 PM",
          "Health Auto Export: Nov 11, 2026, 8:00 AM",
        ],
      ]);
      expect(cellTexts(await findUserRow("carol"))).toEqual([
        "carol",
        "carol@example.com",
        "Member",
        "Being deleted",
        "Nov 5, 2026",
        "Nov 6, 2026, 11:00 AM",
        "5,120",
        "about 911.4 kB",
        "0",
        [
          "Native format: Nov 6, 2026, 11:05 AM",
          "Command line: Nov 6, 2026, 10:00 AM",
        ],
      ]);
      expect(cellTexts(await findUserRow("admin"))).toEqual([
        "admin",
        "None",
        "Admin",
        "Active",
        "Sep 1, 2026",
        "Nov 11, 2026, 12:00 PM",
        "34,567,890",
        "about 6.2 GB",
        "1",
        ["Native format: Nov 11, 2026, 7:00 AM"],
      ]);
    });

    it("given a user who never logged in and never imported, then their last login and last imports say never", async () => {
      fakeAdminUsers([dave]);
      await openUsersPage();

      expect(cellTexts(await findUserRow("dave"))).toEqual([
        "dave",
        "dave@example.com",
        "Member",
        "Active",
        "Nov 13, 2026",
        "Never",
        "0",
        "about 0 bytes",
        "0",
        "Never",
      ]);
    });

    it("given an admin in another timezone, then the dates are in their timezone, not in the one of the browser", async () => {
      fakeAdminUsers([dave, alice]);
      await openUsersPage({ ...admin, timezone: "America/New_York" });

      expect(cellTexts(await findUserRow("dave"))[4]).toBe("Nov 12, 2026");
      const aliceCells = cellTexts(await findUserRow("alice"));
      expect(aliceCells[5]).toBe("Nov 10, 2026, 3:30 AM");
      expect(aliceCells[9]).toEqual([
        "Apple Health export: Nov 1, 2026, 1:00 PM",
        "Health Auto Export: Nov 11, 2026, 2:00 AM",
      ]);
    });

    it("given the users cannot be loaded, then the page says so", async () => {
      server.use(
        http.get(adminUsersPath, () =>
          rejection({ status: 403, code: "forbidden" }),
        ),
      );
      await openUsersPage();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "You do not have permission to do this.",
      );
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });
  });

  describe("pagination", () => {
    it("given more users than a page, when the admin asks for more, then the next page loads from nextCursor and its users follow the first ones", async () => {
      const user = userEvent.setup();
      const { cursors } = fakeAdminUsers(allUsers, { pageSize: 2 });
      await openUsersPage();
      expect((await userRows()).map((row) => cellTexts(row)[0])).toEqual([
        "dave",
        "carol",
      ]);

      await user.click(screen.getByRole("button", { name: "Show more users" }));

      await waitFor(async () => {
        expect((await userRows()).map((row) => cellTexts(row)[0])).toEqual([
          "dave",
          "carol",
          "alice",
          "admin",
        ]);
      });
      expect(cursors).toEqual([undefined, "2"]);
      expect(
        screen.queryByRole("button", { name: "Show more users" }),
      ).not.toBeInTheDocument();
    });

    it("given more users than a page, when the admin asks for more with the keyboard, then the next page loads", async () => {
      const user = userEvent.setup();
      const { cursors } = fakeAdminUsers(allUsers, { pageSize: 2 });
      await openUsersPage();
      await findUserRow("carol");

      await tabTo(
        user,
        screen.getByRole("button", { name: "Show more users" }),
      );
      await user.keyboard("{Enter}");

      await waitFor(async () => {
        expect(await listedUsernames()).toEqual([
          "dave",
          "carol",
          "alice",
          "admin",
        ]);
      });
      expect(cursors).toEqual([undefined, "2"]);
    });

    it("given users that fit in one page, then the page offers no more", async () => {
      fakeAdminUsers([adminUser]);
      await openUsersPage();

      await findUserRow("admin");
      expect(
        screen.queryByRole("button", { name: "Show more users" }),
      ).not.toBeInTheDocument();
    });
  });

  describe("actions", () => {
    it.each([
      {
        username: "dave",
        items: [
          "Make admin",
          "Disable account",
          "Create password reset link",
          "Delete account",
        ],
      },
      {
        username: "alice",
        items: [
          "Make admin",
          "Enable account",
          "Create password reset link",
          "Delete account",
        ],
      },
      {
        username: "admin",
        items: [
          "Make member",
          "Disable account",
          "Create password reset link",
          "Delete account",
        ],
      },
      { username: "carol", items: ["Delete account"] },
    ])(
      "given the row of $username, then its actions menu offers $items",
      async ({ username, items }) => {
        const user = userEvent.setup();
        fakeAdminUsers();
        await openUsersPage();

        const menu = await openActions(user, username);

        expect(itemNames(menu)).toEqual(items);
      },
    );

    it.each([
      {
        change: "makes a member an admin",
        users: allUsers,
        username: "dave",
        action: "Make admin",
        title: "Make dave an admin?",
        description:
          "dave will administer Verve, without access to the health data of others. Their sessions are revoked, so they log in again.",
        request: { action: "role", id: dave.id, body: { role: "admin" } },
        column: 2,
        shown: "Admin",
      },
      {
        change: "makes an admin a member",
        users: [daveAdmin, adminUser],
        username: "dave",
        action: "Make member",
        title: "Make dave a member?",
        description:
          "dave will no longer administer Verve. Their sessions are revoked, so they log in again.",
        request: { action: "role", id: dave.id, body: { role: "member" } },
        column: 2,
        shown: "Member",
      },
      {
        change: "disables an account",
        users: allUsers,
        username: "dave",
        action: "Disable account",
        title: "Disable dave?",
        description:
          "dave can no longer log in until the account is enabled again. Their sessions are revoked and their API tokens stop working.",
        request: {
          action: "status",
          id: dave.id,
          body: { status: "disabled" },
        },
        column: 3,
        shown: "Disabled",
      },
      {
        change: "enables an account",
        users: allUsers,
        username: "alice",
        action: "Enable account",
        title: "Enable alice?",
        description:
          "alice can log in again, and their active API tokens work again.",
        request: { action: "status", id: alice.id, body: { status: "active" } },
        column: 3,
        shown: "Active",
      },
    ])(
      "given a user, when the admin $change and confirms, then the app sends the request and the row shows the user as the API answers it",
      async ({
        users,
        username,
        action,
        title,
        description,
        request,
        column,
        shown,
      }) => {
        const user = userEvent.setup();
        fakeAdminUsers(users);
        const { requests } = fakeUserActions(users);
        await openUsersPage();

        await chooseAction(user, username, action);
        const dialog = await screen.findByRole("alertdialog", { name: title });
        expect(dialog).toHaveAccessibleDescription(description);
        await user.click(within(dialog).getByRole("button", { name: action }));

        await dialogsClosed();
        expect(cellTexts(await findUserRow(username))[column]).toBe(shown);
        expect(requests).toEqual([request]);
      },
    );

    it("given a confirmation, when the admin cancels, then nothing is sent and the row stays as it was", async () => {
      const user = userEvent.setup();
      fakeAdminUsers();
      const { requests } = fakeUserActions();
      await openUsersPage();

      await chooseAction(user, "dave", "Disable account");
      const dialog = await screen.findByRole("alertdialog", {
        name: "Disable dave?",
      });
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

      await dialogsClosed();
      expect(cellTexts(await findUserRow("dave"))[3]).toBe("Active");
      expect(requests).toEqual([]);
    });

    it.each([
      {
        action: "Make member",
        title: "Make yourself a member?",
        description:
          "You will no longer administer Verve. Your sessions are revoked, so you log in again.",
        request: { action: "role", id: admin.id, body: { role: "member" } },
      },
      {
        action: "Disable account",
        title: "Disable your account?",
        description:
          "You can no longer log in until another admin enables your account. Your sessions are revoked and your API tokens stop working.",
        request: {
          action: "status",
          id: admin.id,
          body: { status: "disabled" },
        },
      },
    ])(
      "given the row of the admin, when they choose $action and it succeeds, then the app goes to the login page, since the change revoked their sessions",
      async ({ action, title, description, request }) => {
        const user = userEvent.setup();
        const users = [daveAdmin, adminUser];
        fakeAdminUsers(users);
        const { requests } = fakeUserActions(users);
        const { queryClient, router } = await openUsersPage();

        await chooseAction(user, "admin", action);
        const dialog = await screen.findByRole("alertdialog", { name: title });
        expect(dialog).toHaveAccessibleDescription(description);
        await user.click(within(dialog).getByRole("button", { name: action }));

        expect(
          await screen.findByRole("heading", { level: 1, name: "Log in" }),
        ).toBeInTheDocument();
        expect(router.state.location.pathname).toBe("/login");
        expect(
          queryClient.getQueryData(getCurrentUserQueryKey()),
        ).toBeUndefined();
        expect(requests).toEqual([request]);
      },
    );
  });

  describe("password reset link", () => {
    it("given a user, when the admin asks for a reset link, then a dialog says what the link does before creating it", async () => {
      const user = userEvent.setup();
      fakeAdminUsers();
      const { requests } = fakeUserActions();
      await openUsersPage();

      await chooseAction(user, "alice", "Create password reset link");

      const dialog = await screen.findByRole("dialog", {
        name: "Create a password reset link for alice?",
      });
      expect(dialog).toHaveAccessibleDescription(
        "alice chooses a new password with the link. It replaces the earlier reset links of alice, which stop working.",
      );
      expect(requests).toEqual([]);
    });

    it("given a reset link whose link is a path, when the admin creates it, then the dialog shows it once with the origin of the page in front, says that it expires after 24 hours and replaces the earlier links of the user, and copies it", async () => {
      const user = userEvent.setup();
      fakeAdminUsers();
      const { requests } = fakeUserActions();
      await openUsersPage();

      const dialog = await createResetLink(user);

      const link = `${window.location.origin}/reset-password#${resetToken}`;
      expect(dialog).toHaveAccessibleDescription(
        "Send this link to alice. It works once, expires after 24 hours and replaces the earlier reset links of alice. Verve shows it only once.",
      );
      expect(
        within(dialog).getByRole("textbox", { name: "Password reset link" }),
      ).toHaveValue(link);
      await user.click(
        within(dialog).getByRole("button", { name: "Copy link" }),
      );
      expect(await navigator.clipboard.readText()).toBe(link);
      expect(
        await within(dialog).findByText("Copied to the clipboard."),
      ).toBeInTheDocument();
      expect(requests).toEqual([{ action: "reset", id: alice.id }]);
    });

    it("given a server with VERVE_PUBLIC_URL, when the admin creates a reset link, then the dialog shows the link as the API gives it", async () => {
      const user = userEvent.setup();
      fakeAdminUsers();
      fakeUserActions(allUsers, { publicUrl: "https://verve.example.com" });
      await openUsersPage();

      const dialog = await createResetLink(user);

      expect(
        within(dialog).getByRole("textbox", { name: "Password reset link" }),
      ).toHaveValue(`https://verve.example.com/reset-password#${resetToken}`);
    });

    it.each([
      {
        name: "chooses Done",
        close: (user: UserEvent, dialog: HTMLElement) =>
          user.click(within(dialog).getByRole("button", { name: "Done" })),
      },
      {
        name: "presses Escape",
        close: (user: UserEvent) => user.keyboard("{Escape}"),
      },
    ])(
      "given the dialog with a reset link, when the admin $name, then the link leaves memory: it is in no cache and no storage, and the action asks again before creating another link",
      async ({ close }) => {
        const user = userEvent.setup();
        fakeAdminUsers();
        fakeUserActions();
        const { queryClient } = await openUsersPage();
        const dialog = await createResetLink(user);
        expect(queryCacheContents(queryClient)).not.toContain(resetToken);
        expect(storageContents()).not.toContain(resetToken);

        await close(user, dialog);

        await dialogsClosed();
        await waitFor(() => {
          expect(mutationCacheContents(queryClient)).not.toContain(resetToken);
        });
        expect(queryCacheContents(queryClient)).not.toContain(resetToken);
        expect(storageContents()).not.toContain(resetToken);
        expect(JSON.stringify(window.history.state)).not.toContain(resetToken);
        await chooseAction(user, "alice", "Create password reset link");
        expect(
          await screen.findByRole("dialog", {
            name: "Create a password reset link for alice?",
          }),
        ).toBeInTheDocument();
        expect(
          screen.queryByDisplayValue(new RegExp(resetToken)),
        ).not.toBeInTheDocument();
      },
    );
  });

  describe("deletion", () => {
    it("given the deletion, when the admin opens it, then a dialog says that all the data of the user will be removed and asks to type the username", async () => {
      const user = userEvent.setup();
      fakeAdminUsers();
      await openUsersPage();

      const { dialog, confirmation } = await openDeletion(user, "dave");

      expect(dialog).toHaveAccessibleDescription(
        "Every sample, workout, route, import, source, token and session of dave will be removed. This cannot be undone.",
      );
      expect(confirmation).toHaveValue("");
    });

    it.each(["Dave", "dav", "dave ", " dave", "DAVE"])(
      "given the deletion, when the admin types %j, then its button stays disabled, since the text must match the username exactly, case included",
      async (typed) => {
        const user = userEvent.setup();
        fakeAdminUsers();
        const { requests } = fakeUserActions();
        await openUsersPage();
        const { confirmation, submit } = await openDeletion(user, "dave");
        expect(submit).toBeDisabled();

        await user.type(confirmation, typed);
        await user.type(confirmation, "{Enter}");

        expect(submit).toBeDisabled();
        expect(requests).toEqual([]);
      },
    );

    it("given the deletion, when the admin types the username and confirms, and the API answers 202, then the row shows the status being deleted and offers only the deletion", async () => {
      const user = userEvent.setup();
      fakeAdminUsers();
      const { requests } = fakeUserActions();
      await openUsersPage();
      const { confirmation, submit } = await openDeletion(user, "dave");

      await user.type(confirmation, "dave");
      expect(submit).toBeEnabled();
      await user.click(submit);

      await dialogsClosed();
      expect(cellTexts(await findUserRow("dave"))[3]).toBe("Being deleted");
      expect(requests).toEqual([
        { action: "delete", id: dave.id, body: { confirmation: "dave" } },
      ]);
      expect(itemNames(await openActions(user, "dave"))).toEqual([
        "Delete account",
      ]);
    });

    it("given a user being deleted, when the admin deletes the account again, then the app sends the deletion, which queues its job again", async () => {
      const user = userEvent.setup();
      fakeAdminUsers();
      const { requests } = fakeUserActions();
      await openUsersPage();
      const { confirmation, submit } = await openDeletion(user, "carol");

      await user.type(confirmation, "carol");
      await user.click(submit);

      await dialogsClosed();
      expect(cellTexts(await findUserRow("carol"))[3]).toBe("Being deleted");
      expect(requests).toEqual([
        { action: "delete", id: carol.id, body: { confirmation: "carol" } },
      ]);
    });

    it("given the account of the admin, when they delete it and the API answers 202, then the app clears its cache and goes to the login page, which says that the account is being deleted", async () => {
      const user = userEvent.setup();
      fakeAdminUsers();
      const { requests } = fakeUserActions();
      const { queryClient, router } = await openUsersPage();
      const cachedKey = ["data of the account"];
      queryClient.setQueryData(cachedKey, "health data");
      const { dialog, confirmation, submit } = await openDeletion(
        user,
        "admin",
        "Delete your account?",
      );
      expect(dialog).toHaveAccessibleDescription(
        "Every sample, workout, route, import, source, token and session of your account will be removed. This cannot be undone.",
      );

      await user.type(confirmation, "admin");
      await user.click(submit);

      expect(
        await screen.findByRole("heading", { level: 1, name: "Log in" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent(
        "Your account is being deleted, with all its data.",
      );
      expect(router.state.location.pathname).toBe("/login");
      expect(queryClient.getQueryData(cachedKey)).toBeUndefined();
      expect(
        queryClient.getQueryData(getCurrentUserQueryKey()),
      ).toBeUndefined();
      expect(requests).toEqual([
        { action: "delete", id: admin.id, body: { confirmation: "admin" } },
      ]);
    });
  });

  describe("errors", () => {
    /** The requests of the actions, and how the admin confirms each one. */
    const flows = {
      role: {
        method: http.put,
        path: `${adminUsersPath}/:id/role`,
        username: "dave",
        action: "Make admin",
        dialog: { role: "alertdialog", name: "Make dave an admin?" },
        confirm: "Make admin",
      },
      status: {
        method: http.put,
        path: `${adminUsersPath}/:id/status`,
        username: "admin",
        action: "Disable account",
        dialog: { role: "alertdialog", name: "Disable your account?" },
        confirm: "Disable account",
      },
      reset: {
        method: http.post,
        path: `${adminUsersPath}/:id/password-reset`,
        username: "alice",
        action: "Create password reset link",
        dialog: {
          role: "dialog",
          name: "Create a password reset link for alice?",
        },
        confirm: "Create link",
      },
      deletion: {
        method: http.delete,
        path: `${adminUsersPath}/:id`,
        username: "dave",
        action: "Delete account",
        dialog: { role: "alertdialog", name: "Delete dave?" },
        confirm: "Delete account",
        typed: "dave",
      },
    } as const;

    it.each([
      {
        flow: "role" as const,
        status: 404,
        code: "not_found",
        message: "This item no longer exists. Reload the page.",
      },
      {
        flow: "role" as const,
        status: 409,
        code: "user_deleting",
        message: "This account is already being deleted.",
      },
      {
        flow: "status" as const,
        status: 409,
        code: "last_admin",
        message:
          "This is the last active admin of Verve. Make another account an admin first.",
      },
      {
        flow: "reset" as const,
        status: 409,
        code: "user_deleting",
        message: "This account is already being deleted.",
      },
      {
        flow: "reset" as const,
        status: 403,
        code: "forbidden",
        message: "You do not have permission to do this.",
      },
      {
        flow: "deletion" as const,
        status: 422,
        code: "confirmation_mismatch",
        message:
          "The text does not match the username. Type it exactly, case included.",
      },
      {
        flow: "deletion" as const,
        status: 409,
        code: "last_admin",
        message:
          "This is the last active admin of Verve. Make another account an admin first.",
      },
      {
        flow: "deletion" as const,
        status: 409,
        code: "user_deleting",
        message: "This account is already being deleted.",
      },
      {
        flow: "deletion" as const,
        status: 404,
        code: "not_found",
        message: "This item no longer exists. Reload the page.",
      },
    ])(
      "given the $flow dialog, when the API answers $code, then the dialog stays open with its translated message",
      async ({ flow, status, code, message }) => {
        const user = userEvent.setup();
        const { method, path, username, action, dialog, confirm, ...rest } =
          flows[flow];
        fakeAdminUsers();
        server.use(method(path, () => rejection({ status, code })));
        const { router } = await openUsersPage();

        await chooseAction(user, username, action);
        const opened = await screen.findByRole(dialog.role, {
          name: dialog.name,
        });
        if ("typed" in rest) {
          await user.type(within(opened).getByRole("textbox"), rest.typed);
        }
        await user.click(within(opened).getByRole("button", { name: confirm }));

        expect(await within(opened).findByRole("alert")).toHaveTextContent(
          message,
        );
        expect(screen.getByRole(dialog.role, { name: dialog.name })).toBe(
          opened,
        );
        expect(router.state.location.pathname).toBe("/admin/users");
      },
    );
  });

  describe("keyboard", () => {
    it("given the keyboard only, when the admin opens the menu of a row, chooses a change and confirms it, then each step works and the focus returns to the actions button", async () => {
      const user = userEvent.setup();
      fakeAdminUsers();
      const { requests } = fakeUserActions();
      await openUsersPage();
      const actions = within(await findUserRow("dave")).getByRole("button", {
        name: "Actions for dave",
      });

      await tabTo(user, actions);
      await user.keyboard("{Enter}");
      const menu = await screen.findByRole("menu", {
        name: "Actions for dave",
      });
      await waitFor(() => {
        expect(
          within(menu).getByRole("menuitem", { name: "Make admin" }),
        ).toHaveFocus();
      });
      await user.keyboard("{ArrowDown}");
      expect(
        within(menu).getByRole("menuitem", { name: "Disable account" }),
      ).toHaveFocus();
      await user.keyboard("{Enter}");
      const dialog = await screen.findByRole("alertdialog", {
        name: "Disable dave?",
      });
      await tabTo(
        user,
        within(dialog).getByRole("button", { name: "Disable account" }),
      );
      await user.keyboard("{Enter}");

      await dialogsClosed();
      expect(requests).toEqual([
        { action: "status", id: dave.id, body: { status: "disabled" } },
      ]);
      expect(cellTexts(await findUserRow("dave"))[3]).toBe("Disabled");
      await waitFor(() => {
        expect(actions).toHaveFocus();
      });
    });

    it("given the keyboard only, when the admin creates a reset link, copies it and presses Escape, then each step works and the focus returns to the actions button", async () => {
      const user = userEvent.setup();
      fakeAdminUsers();
      fakeUserActions();
      await openUsersPage();
      const actions = within(await findUserRow("alice")).getByRole("button", {
        name: "Actions for alice",
      });

      await tabTo(user, actions);
      await user.keyboard("{Enter}");
      const menu = await screen.findByRole("menu", {
        name: "Actions for alice",
      });
      const item = within(menu).getByRole("menuitem", {
        name: "Create password reset link",
      });
      await user.keyboard("{ArrowDown}{ArrowDown}");
      expect(item).toHaveFocus();
      await user.keyboard("{Enter}");
      const dialog = await screen.findByRole("dialog", {
        name: "Create a password reset link for alice?",
      });
      await tabTo(
        user,
        within(dialog).getByRole("button", { name: "Create link" }),
      );
      await user.keyboard("{Enter}");
      const created = await screen.findByRole("dialog", {
        name: "Password reset link created",
      });
      await tabTo(
        user,
        within(created).getByRole("button", { name: "Copy link" }),
      );
      await user.keyboard("{Enter}");
      expect(await navigator.clipboard.readText()).toBe(
        `${window.location.origin}/reset-password#${resetToken}`,
      );
      await user.keyboard("{Escape}");

      await dialogsClosed();
      await waitFor(() => {
        expect(actions).toHaveFocus();
      });
    });

    it("given the keyboard only, when the admin deletes an account, types the username and presses Enter, then the deletion is sent and the focus returns to the actions button", async () => {
      const user = userEvent.setup();
      fakeAdminUsers();
      const { requests } = fakeUserActions();
      await openUsersPage();
      const actions = within(await findUserRow("dave")).getByRole("button", {
        name: "Actions for dave",
      });

      await tabTo(user, actions);
      await user.keyboard("{Enter}");
      const menu = await screen.findByRole("menu", {
        name: "Actions for dave",
      });
      await user.keyboard("{End}");
      expect(
        within(menu).getByRole("menuitem", { name: "Delete account" }),
      ).toHaveFocus();
      await user.keyboard("{Enter}");
      const dialog = await screen.findByRole("alertdialog", {
        name: "Delete dave?",
      });
      await tabTo(
        user,
        within(dialog).getByRole("textbox", { name: "Type dave to confirm" }),
      );
      await user.keyboard("dave{Enter}");

      await dialogsClosed();
      expect(requests).toEqual([
        { action: "delete", id: dave.id, body: { confirmation: "dave" } },
      ]);
      await waitFor(() => {
        expect(actions).toHaveFocus();
      });
    });

    it("given the menu of a row, when the admin presses Escape, then it closes and the focus returns to the actions button", async () => {
      const user = userEvent.setup();
      fakeAdminUsers();
      await openUsersPage();
      const actions = within(await findUserRow("dave")).getByRole("button", {
        name: "Actions for dave",
      });

      await tabTo(user, actions);
      await user.keyboard("{Enter}");
      await screen.findByRole("menu", { name: "Actions for dave" });
      await user.keyboard("{Escape}");

      await waitFor(() => {
        expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      });
      expect(actions).toHaveFocus();
    });
  });

  describe("translation", () => {
    const languages = [
      {
        lng: "en",
        title: "Users",
        columns: [
          "Username",
          "Email",
          "Role",
          "Status",
          "Created",
          "Last login",
          "Samples",
          "Storage used",
          "Active tokens",
          "Last imports",
          "Actions",
        ],
        rows: {
          alice: [
            "alice",
            "alice@example.com",
            "Member",
            "Disabled",
            "Oct 1, 2026",
            "Nov 10, 2026, 9:30 AM",
            "1,234,567",
            "about 219.8 MB",
            "2",
            [
              "Apple Health export: Nov 1, 2026, 7:00 PM",
              "Health Auto Export: Nov 11, 2026, 8:00 AM",
            ],
          ],
          dave: [
            "dave",
            "dave@example.com",
            "Member",
            "Active",
            "Nov 13, 2026",
            "Never",
            "0",
            "about 0 bytes",
            "0",
            "Never",
          ],
          carol: [
            "carol",
            "carol@example.com",
            "Member",
            "Being deleted",
            "Nov 5, 2026",
            "Nov 6, 2026, 11:00 AM",
            "5,120",
            "about 911.4 kB",
            "0",
            [
              "Native format: Nov 6, 2026, 11:05 AM",
              "Command line: Nov 6, 2026, 10:00 AM",
            ],
          ],
          admin: [
            "admin",
            "None",
            "Admin",
            "Active",
            "Sep 1, 2026",
            "Nov 11, 2026, 12:00 PM",
            "34,567,890",
            "about 6.2 GB",
            "1",
            ["Native format: Nov 11, 2026, 7:00 AM"],
          ],
        },
        more: "Show more users",
        invite: {
          open: "Invite user",
          title: "Invite a user",
          username: "Username",
          usernameRequired: "Enter a username.",
          email: "Email (optional)",
          emailTaken: "Another account already has this email address.",
          role: "Role",
          member: /^Member/,
          admin: /^Admin/,
          cancel: "Cancel",
          submit: "Create invitation",
        },
        invited: {
          title: "Invitation created",
          description:
            "Send this link to erin. It works once and expires after 72 hours. Verve shows it only once.",
          link: "Invitation link",
          copy: "Copy link",
          done: "Done",
        },
        actions: {
          label: (username: string) => `Actions for ${username}`,
          menus: {
            dave: [
              "Make member",
              "Disable account",
              "Create password reset link",
              "Delete account",
            ],
            alice: [
              "Make admin",
              "Enable account",
              "Create password reset link",
              "Delete account",
            ],
            carol: ["Delete account"],
          },
          cancel: "Cancel",
          confirmations: [
            {
              username: "dave",
              item: "Make member",
              title: "Make dave a member?",
              description:
                "dave will no longer administer Verve. Their sessions are revoked, so they log in again.",
            },
            {
              username: "dave",
              item: "Disable account",
              title: "Disable dave?",
              description:
                "dave can no longer log in until the account is enabled again. Their sessions are revoked and their API tokens stop working.",
            },
            {
              username: "alice",
              item: "Make admin",
              title: "Make alice an admin?",
              description:
                "alice will administer Verve, without access to the health data of others. Their sessions are revoked, so they log in again.",
            },
            {
              username: "alice",
              item: "Enable account",
              title: "Enable alice?",
              description:
                "alice can log in again, and their active API tokens work again.",
            },
            {
              username: "admin",
              item: "Make member",
              title: "Make yourself a member?",
              description:
                "You will no longer administer Verve. Your sessions are revoked, so you log in again.",
            },
            {
              username: "admin",
              item: "Disable account",
              title: "Disable your account?",
              description:
                "You can no longer log in until another admin enables your account. Your sessions are revoked and your API tokens stop working.",
            },
            {
              username: "dave",
              item: "Delete account",
              title: "Delete dave?",
              description:
                "Every sample, workout, route, import, source, token and session of dave will be removed. This cannot be undone.",
              field: "Type dave to confirm",
            },
            {
              username: "admin",
              item: "Delete account",
              title: "Delete your account?",
              description:
                "Every sample, workout, route, import, source, token and session of your account will be removed. This cannot be undone.",
              field: "Type admin to confirm",
            },
          ],
          reset: {
            item: "Create password reset link",
            title: "Create a password reset link for alice?",
            description:
              "alice chooses a new password with the link. It replaces the earlier reset links of alice, which stop working.",
            create: "Create link",
            created: {
              title: "Password reset link created",
              description:
                "Send this link to alice. It works once, expires after 24 hours and replaces the earlier reset links of alice. Verve shows it only once.",
              link: "Password reset link",
              copy: "Copy link",
              done: "Done",
            },
          },
          errors: [
            "The text does not match the username. Type it exactly, case included.",
            "This account is already being deleted.",
            "This item no longer exists. Reload the page.",
          ],
        },
      },
      {
        lng: "fr",
        title: "Utilisateurs",
        columns: [
          "Nom d'utilisateur",
          "E-mail",
          "Rôle",
          "Statut",
          "Création",
          "Dernière connexion",
          "Échantillons",
          "Stockage utilisé",
          "Jetons actifs",
          "Dernières importations",
          "Actions",
        ],
        rows: {
          alice: [
            "alice",
            "alice@example.com",
            "Membre",
            "Désactivé",
            "1 oct. 2026",
            "10 nov. 2026, 09:30",
            "1 234 567",
            "environ 219,8 Mo",
            "2",
            [
              "Export Apple Santé : 1 nov. 2026, 19:00",
              "Health Auto Export : 11 nov. 2026, 08:00",
            ],
          ],
          dave: [
            "dave",
            "dave@example.com",
            "Membre",
            "Actif",
            "13 nov. 2026",
            "Jamais",
            "0",
            "environ 0 octet",
            "0",
            "Jamais",
          ],
          carol: [
            "carol",
            "carol@example.com",
            "Membre",
            "Suppression en cours",
            "5 nov. 2026",
            "6 nov. 2026, 11:00",
            "5 120",
            "environ 911,4 ko",
            "0",
            [
              "Format natif : 6 nov. 2026, 11:05",
              "Ligne de commande : 6 nov. 2026, 10:00",
            ],
          ],
          admin: [
            "admin",
            "Aucun",
            "Administrateur",
            "Actif",
            "1 sept. 2026",
            "11 nov. 2026, 12:00",
            "34 567 890",
            "environ 6,2 Go",
            "1",
            ["Format natif : 11 nov. 2026, 07:00"],
          ],
        },
        more: "Afficher plus d'utilisateurs",
        invite: {
          open: "Inviter un utilisateur",
          title: "Inviter un utilisateur",
          username: "Nom d'utilisateur",
          usernameRequired: "Saisissez un nom d'utilisateur.",
          email: "E-mail (facultatif)",
          emailTaken: "Un autre compte a déjà cette adresse e-mail.",
          role: "Rôle",
          member: /^Membre/,
          admin: /^Administrateur/,
          cancel: "Annuler",
          submit: "Créer l'invitation",
        },
        invited: {
          title: "Invitation créée",
          description:
            "Envoyez ce lien à erin. Il ne fonctionne qu'une fois et expire au bout de 72 heures. Verve ne l'affiche qu'une fois.",
          link: "Lien d'invitation",
          copy: "Copier le lien",
          done: "Terminé",
        },
        actions: {
          label: (username: string) => `Actions pour ${username}`,
          menus: {
            dave: [
              "Rendre membre",
              "Désactiver le compte",
              "Créer un lien de réinitialisation du mot de passe",
              "Supprimer le compte",
            ],
            alice: [
              "Rendre administrateur",
              "Réactiver le compte",
              "Créer un lien de réinitialisation du mot de passe",
              "Supprimer le compte",
            ],
            carol: ["Supprimer le compte"],
          },
          cancel: "Annuler",
          confirmations: [
            {
              username: "dave",
              item: "Rendre membre",
              title: "Rendre dave membre ?",
              description:
                "dave n'administrera plus Verve. Ses sessions sont révoquées : il faudra se reconnecter.",
            },
            {
              username: "dave",
              item: "Désactiver le compte",
              title: "Désactiver dave ?",
              description:
                "dave ne peut plus se connecter tant que le compte n'est pas réactivé. Ses sessions sont révoquées et ses jetons d'API cessent de fonctionner.",
            },
            {
              username: "alice",
              item: "Rendre administrateur",
              title: "Rendre alice administrateur ?",
              description:
                "alice administrera Verve, sans accès aux données de santé des autres. Ses sessions sont révoquées : il faudra se reconnecter.",
            },
            {
              username: "alice",
              item: "Réactiver le compte",
              title: "Réactiver alice ?",
              description:
                "alice peut de nouveau se connecter, et ses jetons d'API actifs fonctionnent de nouveau.",
            },
            {
              username: "admin",
              item: "Rendre membre",
              title: "Devenir membre ?",
              description:
                "Vous n'administrerez plus Verve. Vos sessions sont révoquées : vous devrez vous reconnecter.",
            },
            {
              username: "admin",
              item: "Désactiver le compte",
              title: "Désactiver votre compte ?",
              description:
                "Vous ne pouvez plus vous connecter tant qu'un autre administrateur ne réactive pas votre compte. Vos sessions sont révoquées et vos jetons d'API cessent de fonctionner.",
            },
            {
              username: "dave",
              item: "Supprimer le compte",
              title: "Supprimer dave ?",
              description:
                "Tous les échantillons, entraînements, parcours, imports, sources, jetons et sessions de dave seront supprimés. Cette action est irréversible.",
              field: "Saisissez dave pour confirmer",
            },
            {
              username: "admin",
              item: "Supprimer le compte",
              title: "Supprimer votre compte ?",
              description:
                "Tous les échantillons, entraînements, parcours, imports, sources, jetons et sessions de votre compte seront supprimés. Cette action est irréversible.",
              field: "Saisissez admin pour confirmer",
            },
          ],
          reset: {
            item: "Créer un lien de réinitialisation du mot de passe",
            title:
              "Créer un lien de réinitialisation du mot de passe pour alice ?",
            description:
              "alice choisit un nouveau mot de passe avec ce lien. Il remplace les liens de réinitialisation précédents de alice, qui cessent de fonctionner.",
            create: "Créer le lien",
            created: {
              title: "Lien de réinitialisation créé",
              description:
                "Envoyez ce lien à alice. Il ne fonctionne qu'une fois, expire au bout de 24 heures et remplace les liens de réinitialisation précédents de alice. Verve ne l'affiche qu'une fois.",
              link: "Lien de réinitialisation du mot de passe",
              copy: "Copier le lien",
              done: "Terminé",
            },
          },
          errors: [
            "Le texte ne correspond pas au nom d'utilisateur. Saisissez-le exactement, en respectant les majuscules.",
            "Ce compte est déjà en cours de suppression.",
            "Cet élément n'existe plus. Rechargez la page.",
          ],
        },
      },
    ];

    it.each(languages)(
      "given the app in $lng, then the page, its table and its more button are translated",
      async ({ lng, title, columns, rows, more }) => {
        const i18n = await initI18n();
        await i18n.changeLanguage(lng);
        fakeAdminUsers(allUsers, { pageSize: 3 });
        await openUsersPage(admin, title);

        const table = await screen.findByRole("table", { name: title });
        expect(
          within(table)
            .getAllByRole("columnheader")
            .map((header) => header.textContent),
        ).toEqual(columns);
        for (const username of ["dave", "carol", "alice"] as const) {
          expect(cellTexts(await findUserRow(username, title))).toEqual(
            rows[username],
          );
        }
        await userEvent
          .setup()
          .click(screen.getByRole("button", { name: more }));
        expect(cellTexts(await findUserRow("admin", title))).toEqual(
          rows.admin,
        );
      },
    );

    it.each(languages)(
      "given the app in $lng, then the invite dialog, its errors and its link are translated",
      async ({ lng, title, invite, invited }) => {
        const user = userEvent.setup();
        const i18n = await initI18n();
        await i18n.changeLanguage(lng);
        fakeAdminUsers();
        fakeInvitations();
        await openUsersPage(admin, title);

        await user.click(screen.getByRole("button", { name: invite.open }));
        const dialog = await screen.findByRole("dialog", {
          name: invite.title,
        });
        const username = within(dialog).getByRole("textbox", {
          name: invite.username,
        });
        const email = within(dialog).getByRole("textbox", {
          name: invite.email,
        });
        const roles = within(dialog).getByRole("radiogroup", {
          name: invite.role,
        });
        expect(
          within(roles).getByRole("radio", { name: invite.member }),
        ).toBeChecked();
        expect(
          within(roles).getByRole("radio", { name: invite.admin }),
        ).toBeInTheDocument();
        expect(
          within(dialog).getByRole("button", { name: invite.cancel }),
        ).toBeInTheDocument();
        const submit = within(dialog).getByRole("button", {
          name: invite.submit,
        });

        await user.click(submit);
        expect(username).toHaveAccessibleDescription(invite.usernameRequired);

        await user.type(username, "erin");
        await user.type(email, "alice@example.com");
        await user.click(submit);
        await waitFor(() => {
          expect(email).toHaveAccessibleDescription(invite.emailTaken);
        });

        await user.clear(email);
        await user.click(submit);
        const created = await screen.findByRole("dialog", {
          name: invited.title,
        });
        expect(created).toHaveAccessibleDescription(invited.description);
        expect(
          within(created).getByRole("textbox", { name: invited.link }),
        ).toHaveValue(`${window.location.origin}/invite#${invitationToken}`);
        expect(
          within(created).getByRole("button", { name: invited.copy }),
        ).toBeInTheDocument();
        expect(
          within(created).getByRole("button", { name: invited.done }),
        ).toBeInTheDocument();
      },
    );

    it.each(languages)(
      "given the app in $lng, then the actions menu of each row and the confirmation of each action are translated",
      async ({ lng, title, actions }) => {
        const user = userEvent.setup();
        const i18n = await initI18n();
        await i18n.changeLanguage(lng);
        fakeAdminUsers([daveAdmin, carol, alice, adminUser]);
        await openUsersPage(admin, title);

        for (const [username, items] of Object.entries(actions.menus)) {
          const menu = await openActions(
            user,
            username,
            actions.label(username),
            title,
          );
          expect(itemNames(menu)).toEqual(items);
          await user.keyboard("{Escape}");
          await waitFor(() => {
            expect(screen.queryByRole("menu")).not.toBeInTheDocument();
          });
        }
        for (const confirmation of actions.confirmations) {
          const menu = await openActions(
            user,
            confirmation.username,
            actions.label(confirmation.username),
            title,
          );
          await user.click(
            within(menu).getByRole("menuitem", { name: confirmation.item }),
          );
          const dialog = await screen.findByRole("alertdialog", {
            name: confirmation.title,
          });
          expect(dialog).toHaveAccessibleDescription(confirmation.description);
          expect(
            within(dialog).getByRole("button", { name: confirmation.item }),
          ).toBeInTheDocument();
          if ("field" in confirmation) {
            expect(
              within(dialog).getByRole("textbox", { name: confirmation.field }),
            ).toBeInTheDocument();
          }
          await user.click(
            within(dialog).getByRole("button", { name: actions.cancel }),
          );
          await dialogsClosed();
        }
      },
    );

    it.each(languages)(
      "given the app in $lng, then the dialog of a password reset link is translated",
      async ({ lng, title, actions: { label, reset, cancel } }) => {
        const user = userEvent.setup();
        const i18n = await initI18n();
        await i18n.changeLanguage(lng);
        fakeAdminUsers();
        fakeUserActions();
        await openUsersPage(admin, title);

        const menu = await openActions(user, "alice", label("alice"), title);
        await user.click(
          within(menu).getByRole("menuitem", { name: reset.item }),
        );
        const dialog = await screen.findByRole("dialog", { name: reset.title });
        expect(dialog).toHaveAccessibleDescription(reset.description);
        expect(
          within(dialog).getByRole("button", { name: cancel }),
        ).toBeInTheDocument();
        await user.click(
          within(dialog).getByRole("button", { name: reset.create }),
        );

        const created = await screen.findByRole("dialog", {
          name: reset.created.title,
        });
        expect(created).toHaveAccessibleDescription(reset.created.description);
        expect(
          within(created).getByRole("textbox", { name: reset.created.link }),
        ).toHaveValue(`${window.location.origin}/reset-password#${resetToken}`);
        expect(
          within(created).getByRole("button", { name: reset.created.copy }),
        ).toBeInTheDocument();
        expect(
          within(created).getByRole("button", { name: reset.created.done }),
        ).toBeInTheDocument();
      },
    );

    it.each(languages)(
      "given the app in $lng, then confirmation_mismatch, user_deleting and not_found are translated",
      async ({ lng, title, actions: { label, confirmations, errors } }) => {
        const user = userEvent.setup();
        const i18n = await initI18n();
        await i18n.changeLanguage(lng);
        const answers = [
          { status: 422, code: "confirmation_mismatch" },
          { status: 409, code: "user_deleting" },
          { status: 404, code: "not_found" },
        ];
        fakeAdminUsers();
        server.use(
          http.delete(`${adminUsersPath}/:id`, () =>
            rejection(answers.shift() ?? { status: 500, code: "internal" }),
          ),
        );
        await openUsersPage(admin, title);
        const deletion = confirmations.find(
          (confirmation) =>
            confirmation.username === "dave" && "field" in confirmation,
        );
        if (deletion === undefined || !("field" in deletion)) {
          throw new Error("no deletion of dave");
        }

        const menu = await openActions(user, "dave", label("dave"), title);
        await user.click(
          within(menu).getByRole("menuitem", { name: deletion.item }),
        );
        const dialog = await screen.findByRole("alertdialog", {
          name: deletion.title,
        });
        await user.type(
          within(dialog).getByRole("textbox", { name: deletion.field }),
          "dave",
        );
        const submit = within(dialog).getByRole("button", {
          name: deletion.item,
        });
        for (const message of errors) {
          await user.click(submit);
          await waitFor(() => {
            expect(within(dialog).getByRole("alert")).toHaveTextContent(
              message,
            );
          });
        }
      },
    );
  });
});
