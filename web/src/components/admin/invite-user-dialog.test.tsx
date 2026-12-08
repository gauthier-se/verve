import type { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { rejection } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { admin, fakeAuth, server } from "@/test/server";
import {
  fakeAdminUsers,
  fakeInvitations,
  invitationsPath,
  invitationToken,
} from "@/test/users";

/** Opens the users page for `admin`, once it shows its heading. */
async function openUsersPage() {
  fakeAdminUsers();
  server.use(...fakeAuth({ user: admin, signedIn: true }));
  const rendered = renderRoute("/admin/users");
  await screen.findByRole("heading", { level: 1, name: "Users" });
  return rendered;
}

/** Opens the invite dialog with a click. */
async function openInviteDialog(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Invite user" }));
  return screen.findByRole("dialog", { name: "Invite a user" });
}

/** The fields of the invite dialog. */
function fieldsOf(dialog: HTMLElement) {
  return {
    username: within(dialog).getByRole("textbox", { name: "Username" }),
    email: within(dialog).getByRole("textbox", { name: "Email (optional)" }),
    member: within(dialog).getByRole("radio", { name: /^Member/ }),
    admin: within(dialog).getByRole("radio", { name: /^Admin/ }),
  };
}

interface Invitee {
  username: string;
  email?: string;
  role?: "admin";
}

/** Fills the invite dialog with `invitee` and confirms. */
async function invite(user: UserEvent, dialog: HTMLElement, invitee: Invitee) {
  const fields = fieldsOf(dialog);
  await user.type(fields.username, invitee.username);
  if (invitee.email !== undefined) {
    await user.type(fields.email, invitee.email);
  }
  if (invitee.role === "admin") {
    await user.click(fields.admin);
  }
  await user.click(
    within(dialog).getByRole("button", { name: "Create invitation" }),
  );
}

/** Invites erin from a fresh users page, and returns the dialog of her link. */
async function inviteErin(user: UserEvent) {
  const rendered = await openUsersPage();
  const dialog = await openInviteDialog(user);
  await invite(user, dialog, { username: "erin" });
  const created = await screen.findByRole("dialog", {
    name: "Invitation created",
  });
  return { ...rendered, dialog: created };
}

/** Moves the focus with Tab until it reaches `target`. */
async function tabTo(user: UserEvent, target: HTMLElement) {
  for (let i = 0; i < 30 && document.activeElement !== target; i++) {
    await user.tab();
  }
  expect(target).toHaveFocus();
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

describe("invite dialog", () => {
  describe("invitation", () => {
    it("given the invite dialog, then it asks for a username, an optional email and a role, member by default", async () => {
      const user = userEvent.setup();
      await openUsersPage();

      const dialog = await openInviteDialog(user);

      const fields = fieldsOf(dialog);
      expect(fields.username).toHaveValue("");
      expect(fields.email).toHaveValue("");
      expect(
        within(dialog).getByRole("radiogroup", { name: "Role" }),
      ).toBeInTheDocument();
      expect(fields.member).toBeChecked();
      expect(fields.admin).not.toBeChecked();
    });

    it("given the invite dialog, when the admin enters a username, an email and the role admin and confirms, then the app sends the invitation", async () => {
      const user = userEvent.setup();
      const { created } = fakeInvitations();
      await openUsersPage();
      const dialog = await openInviteDialog(user);

      await invite(user, dialog, {
        username: "erin",
        email: "erin@example.com",
        role: "admin",
      });

      await screen.findByRole("dialog", { name: "Invitation created" });
      expect(created).toEqual([
        { username: "erin", email: "erin@example.com", role: "admin" },
      ]);
    });

    it("given the invite dialog, when the admin enters only a username and confirms, then the app sends the invitation without email, for a member", async () => {
      const user = userEvent.setup();
      const { created } = fakeInvitations();
      await openUsersPage();
      const dialog = await openInviteDialog(user);

      await invite(user, dialog, { username: "erin" });

      await screen.findByRole("dialog", { name: "Invitation created" });
      expect(created).toEqual([{ username: "erin", role: "member" }]);
    });

    it("given an empty username, when the admin confirms, then the field says that it is required and nothing is sent", async () => {
      const user = userEvent.setup();
      const { created } = fakeInvitations();
      await openUsersPage();
      const dialog = await openInviteDialog(user);

      await user.click(
        within(dialog).getByRole("button", { name: "Create invitation" }),
      );

      expect(fieldsOf(dialog).username).toHaveAccessibleDescription(
        "Enter a username.",
      );
      expect(created).toEqual([]);
    });
  });

  describe("errors", () => {
    it.each([
      {
        code: "username_taken",
        invitee: { username: "Alice", email: "erin@example.com" },
        field: "username" as const,
        message: "Another account already has this username.",
      },
      {
        code: "email_taken",
        invitee: { username: "erin", email: "ALICE@example.com" },
        field: "email" as const,
        message: "Another account already has this email address.",
      },
      {
        code: "username_invalid",
        invitee: { username: "erin@home", email: "erin@example.com" },
        field: "username" as const,
        message:
          "Use 1 to 64 characters for the username, without @, spaces or invisible characters.",
      },
      {
        code: "email_invalid",
        invitee: { username: "erin", email: "erin.example.com" },
        field: "email" as const,
        message: "Enter an email address with an @.",
      },
    ])(
      "given the invite dialog, when the API answers $code, then the dialog shows the translated message next to the $field field and keeps what was entered",
      async ({ invitee, field, message }) => {
        const user = userEvent.setup();
        fakeInvitations();
        await openUsersPage();
        const dialog = await openInviteDialog(user);

        await invite(user, dialog, { ...invitee, role: "admin" });

        const fields = fieldsOf(dialog);
        await waitFor(() => {
          expect(fields[field]).toHaveAccessibleDescription(message);
        });
        expect(fields[field]).toHaveAttribute("aria-invalid", "true");
        const other = field === "username" ? fields.email : fields.username;
        expect(other).not.toHaveAccessibleDescription();
        expect(fields.username).toHaveValue(invitee.username);
        expect(fields.email).toHaveValue(invitee.email);
        expect(fields.admin).toBeChecked();
        expect(screen.getByRole("dialog", { name: "Invite a user" })).toBe(
          dialog,
        );
      },
    );

    it("given a field with the message of the API, when the admin changes it, then the message leaves", async () => {
      const user = userEvent.setup();
      fakeInvitations();
      await openUsersPage();
      const dialog = await openInviteDialog(user);
      await invite(user, dialog, { username: "alice" });
      const { username } = fieldsOf(dialog);
      await waitFor(() => {
        expect(username).toHaveAccessibleDescription(
          "Another account already has this username.",
        );
      });

      await user.type(username, "2");

      expect(username).not.toHaveAccessibleDescription();
    });

    it("given an invitation that fails for another reason, then the dialog says so and keeps the form", async () => {
      const user = userEvent.setup();
      server.use(
        http.post(invitationsPath, () =>
          rejection({ status: 403, code: "forbidden" }),
        ),
      );
      await openUsersPage();
      const dialog = await openInviteDialog(user);

      await invite(user, dialog, { username: "erin" });

      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        "You do not have permission to do this.",
      );
      expect(fieldsOf(dialog).username).toHaveValue("erin");
    });
  });

  describe("link", () => {
    it("given a created invitation whose link is a path, then the dialog shows it once with the origin of the page in front, says that it works once and expires after 72 hours, and copies it", async () => {
      const user = userEvent.setup();
      fakeInvitations();
      const { dialog } = await inviteErin(user);

      const link = `${window.location.origin}/invite#${invitationToken}`;
      expect(dialog).toHaveAccessibleDescription(
        "Send this link to erin. It works once and expires after 72 hours. Verve shows it only once.",
      );
      expect(
        within(dialog).getByRole("textbox", { name: "Invitation link" }),
      ).toHaveValue(link);
      await user.click(
        within(dialog).getByRole("button", { name: "Copy link" }),
      );

      expect(await navigator.clipboard.readText()).toBe(link);
      expect(
        await within(dialog).findByText("Copied to the clipboard."),
      ).toBeInTheDocument();
    });

    it("given a server with VERVE_PUBLIC_URL, then the dialog shows the link as the API gives it", async () => {
      const user = userEvent.setup();
      fakeInvitations(undefined, { publicUrl: "https://verve.example.com" });
      const { dialog } = await inviteErin(user);

      expect(
        within(dialog).getByRole("textbox", { name: "Invitation link" }),
      ).toHaveValue(`https://verve.example.com/invite#${invitationToken}`);
    });

    it("given a browser without a clipboard, as over plain HTTP, when the admin copies the link, then the dialog says to copy it by hand", async () => {
      const user = userEvent.setup();
      fakeInvitations();
      const { dialog } = await inviteErin(user);
      // The DOM types declare a clipboard in every context.
      vi.spyOn(navigator, "clipboard", "get").mockReturnValue(
        undefined as unknown as Clipboard,
      );
      onTestFinished(() => {
        vi.restoreAllMocks();
      });

      await user.click(
        within(dialog).getByRole("button", { name: "Copy link" }),
      );

      expect(
        await within(dialog).findByText(
          "Copying failed. Select the text and copy it.",
        ),
      ).toBeInTheDocument();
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
      "given the dialog with a link, when the admin $name, then the link leaves memory: it is in no cache and no storage, and the dialog shows the form again",
      async ({ close }) => {
        const user = userEvent.setup();
        fakeInvitations();
        const { dialog, queryClient } = await inviteErin(user);
        expect(queryCacheContents(queryClient)).not.toContain(invitationToken);
        expect(storageContents()).not.toContain(invitationToken);

        await close(user, dialog);

        await waitFor(() => {
          expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        });
        await waitFor(() => {
          expect(mutationCacheContents(queryClient)).not.toContain(
            invitationToken,
          );
        });
        expect(queryCacheContents(queryClient)).not.toContain(invitationToken);
        expect(storageContents()).not.toContain(invitationToken);
        expect(JSON.stringify(window.history.state)).not.toContain(
          invitationToken,
        );
        const reopened = await openInviteDialog(user);
        expect(fieldsOf(reopened).username).toHaveValue("");
        expect(
          screen.queryByDisplayValue(new RegExp(invitationToken)),
        ).not.toBeInTheDocument();
      },
    );
  });

  describe("keyboard", () => {
    it("given the keyboard only, when the admin opens the dialog, fills it, chooses the role with the arrow keys, confirms, copies the link and closes, then each step works and the focus returns to the invite button", async () => {
      const user = userEvent.setup();
      const { created } = fakeInvitations();
      await openUsersPage();
      const open = screen.getByRole("button", { name: "Invite user" });

      await tabTo(user, open);
      await user.keyboard("{Enter}");
      const dialog = await screen.findByRole("dialog", {
        name: "Invite a user",
      });
      const fields = fieldsOf(dialog);
      await waitFor(() => {
        expect(fields.username).toHaveFocus();
      });
      await user.keyboard("erin");
      await tabTo(user, fields.email);
      await user.keyboard("erin@example.com");
      await tabTo(user, fields.member);
      await user.keyboard("{ArrowDown}");
      expect(fields.admin).toBeChecked();
      await user.keyboard("{Enter}");

      const shown = await screen.findByRole("dialog", {
        name: "Invitation created",
      });
      expect(created).toEqual([
        { username: "erin", email: "erin@example.com", role: "admin" },
      ]);
      await tabTo(
        user,
        within(shown).getByRole("button", { name: "Copy link" }),
      );
      await user.keyboard("{Enter}");
      expect(await navigator.clipboard.readText()).toBe(
        `${window.location.origin}/invite#${invitationToken}`,
      );
      await user.keyboard("{Escape}");

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
      expect(open).toHaveFocus();
    });
  });
});
