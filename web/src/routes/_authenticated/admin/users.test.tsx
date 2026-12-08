import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";

import type { CurrentUser } from "@/api/generated";
import { rejection } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { admin, fakeAuth, server } from "@/test/server";
import {
  adminUser,
  adminUsersPath,
  alice,
  allUsers,
  dave,
  fakeAdminUsers,
} from "@/test/users";

/** Opens the users page for `account`, once it shows its heading. */
async function openUsersPage(account: CurrentUser = admin) {
  server.use(...fakeAuth({ user: account, signedIn: true }));
  const rendered = renderRoute("/admin/users");
  await screen.findByRole("heading", { level: 1, name: "Users" });
  return rendered;
}

/** The rows of the table of users, without its header, once it shows. */
async function userRows() {
  const table = await screen.findByRole("table", { name: "Users" });
  return within(table).getAllByRole("row").slice(1);
}

/** The row of the user named `username`. */
async function findUserRow(username: string) {
  const row = (await userRows()).find(
    (candidate) => within(candidate).queryByText(username) !== null,
  );
  if (row === undefined) {
    throw new Error(`no row for the user ${username}`);
  }
  return row;
}

/** `text` with each run of whitespace, no-break spaces included, as a space. */
function normalize(text: string | null) {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/**
 * The texts of the cells of `row`, in the order of the columns. A cell that
 * lists items, as the last imports do, gives the texts of its items.
 */
function cellTexts(row: HTMLElement) {
  return within(row)
    .getAllByRole("cell")
    .map((cell) => {
      const items = within(cell).queryAllByRole("listitem");
      return items.length === 0
        ? normalize(cell.textContent)
        : items.map((item) => normalize(item.textContent));
    });
}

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

    it("given users that fit in one page, then the page offers no more", async () => {
      fakeAdminUsers([adminUser]);
      await openUsersPage();

      await findUserRow("admin");
      expect(
        screen.queryByRole("button", { name: "Show more users" }),
      ).not.toBeInTheDocument();
    });
  });
});
