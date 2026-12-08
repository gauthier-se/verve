import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";

import type { CurrentUser } from "@/api/generated";
import {
  adminAuditPath,
  aliceEvents,
  aliceLogin,
  deletedInEvents,
  disabledByRoot,
  enabledByTheSystem,
  failedLogins,
  fakeAdminAudit,
  roleChangedByDeletedUser,
  scheduledBackup,
} from "@/test/audit";
import { rejection } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { admin, fakeAuth, server } from "@/test/server";
import { fakeAdminUsers } from "@/test/users";

/** The title of the page in English. */
const title = "Audit log";

/**
 * Opens the audit log at `path` for `account`, once it shows its heading,
 * `heading`. The users of the instance load for the filters.
 */
async function openAuditPage({
  account = admin,
  path = "/admin/audit",
  heading = title,
}: { account?: CurrentUser; path?: string; heading?: string } = {}) {
  server.use(...fakeAuth({ user: account, signedIn: true }));
  fakeAdminUsers();
  const rendered = renderRoute(path);
  await screen.findByRole("heading", { level: 1, name: heading });
  return rendered;
}

/** `text` with each run of whitespace, no-break spaces included, as a space. */
function normalize(text: string | null) {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/** The rows of the table of events named `name`, without its header. */
async function eventRows(name = title) {
  const table = await screen.findByRole("table", { name });
  return within(table).getAllByRole("row").slice(1);
}

/** The texts of the cells of `row`, in the order of the columns. */
function cellTexts(row: HTMLElement) {
  return within(row)
    .getAllByRole("cell")
    .map((cell) => normalize(cell.textContent));
}

/** The name of the icon of the category of the event of `row`. */
function categoryOf(row: HTMLElement) {
  return within(row).getByRole("img").getAttribute("aria-label");
}

/** The texts of the cells of the only row of the table. */
async function onlyRowTexts() {
  const rows = await eventRows();
  expect(rows).toHaveLength(1);
  const [row] = rows;
  if (row === undefined) {
    throw new Error("no row");
  }
  return cellTexts(row);
}

describe("audit log page", () => {
  describe("table", () => {
    it("given events, then the table lists them in the order of the API, newest first, with a column for the time, the type, the actor, the subject, the client IP and the occurrences", async () => {
      fakeAdminAudit(aliceEvents);
      await openAuditPage();

      const table = await screen.findByRole("table", { name: title });
      expect(
        within(table)
          .getAllByRole("columnheader")
          .map((header) => header.textContent),
      ).toEqual([
        "Time",
        "Type",
        "Actor",
        "Subject",
        "Client IP",
        "Occurrences",
      ]);
      expect((await eventRows()).map((row) => cellTexts(row)[1])).toEqual([
        "Login",
        "Account disabled",
        "Failed login",
        "Account enabled",
        "Role changed",
        "auth.passkey_added",
      ]);
    });

    it("given events, then each row shows the time in the timezone of the admin, the icon of the category, the translated type, the actor, the subject, the client IP and, for an aggregated event, its count and last occurrence", async () => {
      fakeAdminAudit(aliceEvents);
      await openAuditPage();

      const rows = await eventRows();

      expect(rows.map(categoryOf)).toEqual([
        "Authentication",
        "Account",
        "Authentication",
        "Account",
        "Account",
        "Other",
      ]);
      expect(rows.map(cellTexts)).toEqual([
        ["Nov 10, 2026, 9:30 AM", "Login", "alice", "", "198.51.100.7", ""],
        [
          "Nov 9, 2026, 6:00 PM",
          "Account disabled",
          "root",
          "alice",
          "192.0.2.20",
          "",
        ],
        [
          "Nov 8, 2026, 8:00 AM",
          "Failed login",
          "",
          "alice",
          "203.0.113.7",
          "22 times, last on Nov 8, 2026, 8:09 AM",
        ],
        ["Nov 7, 2026, 1:00 PM", "Account enabled", "System", "alice", "", ""],
        [
          "Nov 6, 2026, 1:00 PM",
          "Role changed",
          "Deleted user",
          "alice",
          "",
          "",
        ],
        ["Nov 5, 2026, 1:00 PM", "auth.passkey_added", "alice", "", "", ""],
      ]);
    });

    it("given an admin in another timezone, then the times are in their timezone, not in the one of the browser", async () => {
      fakeAdminAudit([failedLogins]);
      await openAuditPage({
        account: { ...admin, timezone: "America/New_York" },
      });

      const cells = await onlyRowTexts();
      expect(cells[0]).toBe("Nov 8, 2026, 2:00 AM");
      expect(cells[5]).toBe("22 times, last on Nov 8, 2026, 2:09 AM");
    });

    it.each([
      {
        name: "an event with a deleted actor",
        event: roleChangedByDeletedUser,
        cells: { actor: "Deleted user", subject: "alice" },
      },
      {
        name: "an event with a deleted subject",
        event: { ...disabledByRoot, subject: deletedInEvents },
        cells: { actor: "root", subject: "Deleted user" },
      },
      {
        name: "an event without actor, recorded by the system",
        event: enabledByTheSystem,
        cells: { actor: "System", subject: "alice" },
      },
      {
        name: "an event without actor or subject, recorded by the system",
        event: scheduledBackup,
        cells: { actor: "System", subject: "" },
      },
      {
        name: "a failed login, whose sender is unknown",
        event: failedLogins,
        cells: { actor: "", subject: "alice" },
      },
      {
        name: "a rejected API token, whose sender is unknown",
        event: {
          ...failedLogins,
          type: "token.rejected",
          count: 1,
          lastAt: failedLogins.occurredAt,
          payload: { id: 3, reason: "revoked" },
        },
        cells: { actor: "", subject: "alice" },
      },
    ])(
      "given $name, then its row names its actor and subject",
      async ({ event, cells }) => {
        fakeAdminAudit([event]);
        await openAuditPage();

        const [, , actor, subject] = await onlyRowTexts();
        expect({ actor, subject }).toEqual(cells);
      },
    );

    it("given an event that occurred once, then its occurrences are empty", async () => {
      fakeAdminAudit([aliceLogin]);
      await openAuditPage();

      expect((await onlyRowTexts())[5]).toBe("");
    });

    it("given the events cannot be loaded, then the page says so", async () => {
      server.use(
        http.get(adminAuditPath, () =>
          rejection({ status: 403, code: "forbidden" }),
        ),
      );
      await openAuditPage();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "You do not have permission to do this.",
      );
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });
  });

  describe("pagination", () => {
    it("given more events than a page, when the admin asks for more, then the next page loads from nextCursor and its events follow the first ones", async () => {
      const user = userEvent.setup();
      const { queries } = fakeAdminAudit(aliceEvents, { pageSize: 4 });
      await openAuditPage();
      expect(await eventRows()).toHaveLength(4);

      await user.click(
        screen.getByRole("button", { name: "Show more events" }),
      );

      await waitFor(async () => {
        expect((await eventRows()).map((row) => cellTexts(row)[1])).toEqual([
          "Login",
          "Account disabled",
          "Failed login",
          "Account enabled",
          "Role changed",
          "auth.passkey_added",
        ]);
      });
      expect(queries).toEqual([{}, { cursor: "4" }]);
      expect(
        screen.queryByRole("button", { name: "Show more events" }),
      ).not.toBeInTheDocument();
    });

    it("given filters and more matching events than a page, when the admin asks for more, then the next page loads from nextCursor with the same filters", async () => {
      const user = userEvent.setup();
      const { queries } = fakeAdminAudit(aliceEvents, { pageSize: 2 });
      await openAuditPage({ path: "/admin/audit?subject=2" });
      expect((await eventRows()).map((row) => cellTexts(row)[1])).toEqual([
        "Account disabled",
        "Failed login",
      ]);

      await user.click(
        screen.getByRole("button", { name: "Show more events" }),
      );

      await waitFor(async () => {
        expect((await eventRows()).map((row) => cellTexts(row)[1])).toEqual([
          "Account disabled",
          "Failed login",
          "Account enabled",
          "Role changed",
        ]);
      });
      expect(queries).toEqual([
        { subject: "2" },
        { subject: "2", cursor: "2" },
      ]);
    });

    it("given events that fit in one page, then the page offers no more", async () => {
      fakeAdminAudit(aliceEvents);
      await openAuditPage();

      expect(await eventRows()).toHaveLength(6);
      expect(
        screen.queryByRole("button", { name: "Show more events" }),
      ).not.toBeInTheDocument();
    });
  });
});
