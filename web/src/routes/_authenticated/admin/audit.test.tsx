import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { delay, http } from "msw";
import { describe, expect, it } from "vitest";

import type { CurrentUser } from "@/api/generated";
import { initI18n } from "@/i18n";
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
import { adminUsersPath, allUsers, fakeAdminUsers } from "@/test/users";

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
  usersPageSize,
}: {
  account?: CurrentUser;
  path?: string;
  heading?: string;
  /** The number of users of a page of GET /api/v1/admin/users. */
  usersPageSize?: number;
} = {}) {
  server.use(...fakeAuth({ user: account, signedIn: true }));
  const { cursors: userCursors } = fakeAdminUsers(allUsers, {
    ...(usersPageSize !== undefined && { pageSize: usersPageSize }),
  });
  const rendered = renderRoute(path);
  await screen.findByRole("heading", { level: 1, name: heading });
  return { ...rendered, userCursors };
}

/** The filters of the page, by their English labels. */
function filters() {
  return {
    type: screen.getByRole("combobox", { name: "Type" }),
    actor: screen.getByRole("combobox", { name: "Actor" }),
    subject: screen.getByRole("combobox", { name: "Subject" }),
    firstDay: screen.getByLabelText("First day"),
    lastDay: screen.getByLabelText("Last day"),
  };
}

/** Moves the focus with Tab until it reaches `target`. */
async function tabTo(user: UserEvent, target: HTMLElement) {
  for (let i = 0; i < 40 && document.activeElement !== target; i++) {
    await user.tab();
  }
  expect(target).toHaveFocus();
}

/** The texts of the options of `select`, in their order. */
function optionTexts(select: HTMLElement) {
  return within(select)
    .getAllByRole("option")
    .map((option) => option.textContent);
}

/** The text of the option that `select` shows. */
function selectedText(select: HTMLElement) {
  return within(select)
    .getAllByRole<HTMLOptionElement>("option")
    .find((option) => option.selected)?.textContent;
}

/**
 * The groups of options of `select`, each as its label followed by the
 * texts of its options.
 */
function optionGroups(select: HTMLElement) {
  return Array.from(select.querySelectorAll("optgroup")).map((group) => [
    group.label,
    ...Array.from(group.querySelectorAll("option")).map(
      (option) => option.textContent,
    ),
  ]);
}

/** Waits until the last request of the events has the query `query`. */
async function lastQueryIs(
  queries: Record<string, string>[],
  query: Record<string, string>,
) {
  await waitFor(() => {
    expect(queries.at(-1)).toEqual(query);
  });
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

  describe("type filter", () => {
    it("given the type filter, then it lists every type, translated and grouped by category, after a choice of every type", async () => {
      fakeAdminAudit(aliceEvents);
      await openAuditPage();

      const { type } = filters();
      expect(optionTexts(type)[0]).toBe("All types");
      expect(selectedText(type)).toBe("All types");
      expect(optionGroups(type)).toEqual([
        [
          "Authentication",
          "Login",
          "Failed login",
          "Logout",
          "Password changed",
          "Password reset with a link",
          "Session revoked",
        ],
        [
          "Account",
          "Account created",
          "User invited",
          "Account disabled",
          "Account enabled",
          "Role changed",
          "Password reset",
          "Password reset link created",
          "Account deletion requested",
          "Account deleted",
        ],
        [
          "API token",
          "API token created",
          "API token revoked",
          "API token rejected",
        ],
        [
          "Import",
          "Import started",
          "Import completed",
          "Import failed",
          "Import cancelled",
        ],
        ["Data", "Data deleted"],
        ["Block rule", "Block rule created", "Block rule removed"],
        ["Backup", "Backup created", "Backup downloaded", "Backup restored"],
        ["Instance", "Instance settings changed"],
      ]);
    });

    it("given the type filter, when the admin picks a type, then the app sends it as type and lists the events that the API answers", async () => {
      const user = userEvent.setup();
      const { queries } = fakeAdminAudit(aliceEvents);
      await openAuditPage();
      await eventRows();

      await user.selectOptions(filters().type, "Failed login");

      await lastQueryIs(queries, { type: "auth.login_failed" });
      await waitFor(async () => {
        expect((await eventRows()).map((row) => cellTexts(row)[1])).toEqual([
          "Failed login",
        ]);
      });
    });

    it("given a type that the web app does not know in the search params, then the filter shows it as is and the app sends it", async () => {
      const { queries } = fakeAdminAudit(aliceEvents);
      await openAuditPage({ path: "/admin/audit?type=auth.passkey_added" });

      expect(selectedText(filters().type)).toBe("auth.passkey_added");
      await lastQueryIs(queries, { type: "auth.passkey_added" });
    });
  });

  describe("user filters", () => {
    it.each(["Actor", "Subject"])(
      "given the %s filter, then it lists the users of the instance by username, after a choice of every user",
      async (name) => {
        fakeAdminAudit(aliceEvents);
        await openAuditPage();

        const select = screen.getByRole("combobox", { name });
        await waitFor(() => {
          expect(optionTexts(select)).toEqual([
            "All users",
            "admin",
            "alice",
            "carol",
            "dave",
          ]);
        });
        expect(selectedText(select)).toBe("All users");
      },
    );

    it("given more users than a page, then the user filters load every page of them", async () => {
      fakeAdminAudit(aliceEvents);
      const { userCursors } = await openAuditPage({ usersPageSize: 2 });

      await waitFor(() => {
        expect(optionTexts(filters().subject)).toEqual([
          "All users",
          "admin",
          "alice",
          "carol",
          "dave",
        ]);
      });
      expect(userCursors).toEqual([undefined, "2"]);
    });

    it.each([
      { name: "Actor", param: "actor" },
      { name: "Subject", param: "subject" },
    ])(
      "given the $name filter, when the admin picks a user, then the app sends their id as $param",
      async ({ name, param }) => {
        const user = userEvent.setup();
        const { queries } = fakeAdminAudit(aliceEvents);
        await openAuditPage();
        const select = screen.getByRole("combobox", { name });
        await within(select).findByRole("option", { name: "alice" });

        await user.selectOptions(select, "alice");

        await lastQueryIs(queries, { [param]: "2" });
      },
    );

    it("given a user filter on a user deleted since then in the search params, then the filter names a deleted user and the app sends their id", async () => {
      const { queries } = fakeAdminAudit(aliceEvents);
      await openAuditPage({ path: "/admin/audit?actor=7" });

      await waitFor(() => {
        expect(selectedText(filters().actor)).toBe("Deleted user");
      });
      await lastQueryIs(queries, { actor: "7" });
      expect(queries).toHaveLength(1);
    });

    it("given the users cannot be loaded, then the filters say so, and a user of the search params shows by id", async () => {
      const { queries } = fakeAdminAudit(aliceEvents);
      server.use(
        http.get(adminUsersPath, () =>
          rejection({ status: 403, code: "forbidden" }),
        ),
      );
      server.use(...fakeAuth({ user: admin, signedIn: true }));
      renderRoute("/admin/audit?actor=7");

      const region = await screen.findByRole("search", { name: "Filters" });
      expect(await within(region).findByRole("alert")).toHaveTextContent(
        "You do not have permission to do this.",
      );
      expect(selectedText(filters().actor)).toBe("User 7");
      await lastQueryIs(queries, { actor: "7" });
    });
  });

  describe("period filter", () => {
    it("given the period filter, when the admin picks a first and a last day, then the app sends from at the start of the first day and to at the start of the day after the last, in the timezone of the admin", async () => {
      const user = userEvent.setup();
      const { queries } = fakeAdminAudit(aliceEvents);
      await openAuditPage();
      await eventRows();

      // Paris changes from UTC+2 to UTC+1 on October 25.
      await user.type(filters().firstDay, "2026-10-20");
      await lastQueryIs(queries, { from: "2026-10-19T22:00:00Z" });
      await user.type(filters().lastDay, "2026-10-31");

      await lastQueryIs(queries, {
        from: "2026-10-19T22:00:00Z",
        to: "2026-10-31T23:00:00Z",
      });
    });

    it.each([
      {
        zone: "America/New_York",
        days: "?from=2026-11-01&to=2026-11-07",
        query: { from: "2026-11-01T04:00:00Z", to: "2026-11-08T05:00:00Z" },
      },
      {
        // Santiago skips from midnight to 1 AM on September 6.
        zone: "America/Santiago",
        days: "?from=2026-09-06&to=2026-09-06",
        query: { from: "2026-09-06T04:00:00Z", to: "2026-09-07T03:00:00Z" },
      },
    ])(
      "given an admin in $zone, then the days of the period start in their timezone, not in the one of the browser",
      async ({ zone, days, query }) => {
        const { queries } = fakeAdminAudit(aliceEvents);
        await openAuditPage({
          account: { ...admin, timezone: zone },
          path: `/admin/audit${days}`,
        });

        await lastQueryIs(queries, query);
      },
    );

    it("given a first day, then a last day before it cannot be picked: the last day starts at the first, and a day before it is not sent", async () => {
      const user = userEvent.setup();
      const { queries } = fakeAdminAudit(aliceEvents);
      const { router } = await openAuditPage({
        path: "/admin/audit?from=2026-11-07",
      });
      const { lastDay } = filters();
      expect(lastDay).toHaveAttribute("min", "2026-11-07");

      await user.type(lastDay, "2026-11-01");

      expect(lastDay).toHaveAccessibleDescription(
        "The last day cannot be before the first day.",
      );
      expect(lastDay).toHaveAttribute("aria-invalid", "true");
      expect(router.state.location.search).toEqual({ from: "2026-11-07" });
      expect(queries.every((query) => query.to === undefined)).toBe(true);
    });

    it("given a last day, then a first day after it cannot be picked: the first day ends at the last, and a day after it is not sent", async () => {
      const user = userEvent.setup();
      const { queries } = fakeAdminAudit(aliceEvents);
      const { router } = await openAuditPage({
        path: "/admin/audit?to=2026-11-01",
      });
      const { firstDay } = filters();
      expect(firstDay).toHaveAttribute("max", "2026-11-01");

      await user.type(firstDay, "2026-11-07");

      expect(firstDay).toHaveAccessibleDescription(
        "The first day cannot be after the last day.",
      );
      expect(router.state.location.search).toEqual({ to: "2026-11-01" });
      expect(queries.every((query) => query.from === undefined)).toBe(true);
    });

    it("given a last day before the first in the search params, then the app leaves the last day out", async () => {
      const { queries } = fakeAdminAudit(aliceEvents);
      await openAuditPage({
        path: "/admin/audit?from=2026-11-07&to=2026-11-01",
      });

      expect(filters().lastDay).toHaveValue("");
      await lastQueryIs(queries, { from: "2026-11-06T23:00:00Z" });
      expect(queries).toHaveLength(1);
    });

    it("given the last day of the year 9999 in the search params, whose next day has no date to send, then the app leaves the last day out", async () => {
      const { queries } = fakeAdminAudit(aliceEvents);
      await openAuditPage({
        path: "/admin/audit?from=2026-11-07&to=9999-12-31",
      });

      expect(filters().lastDay).toHaveValue("");
      await lastQueryIs(queries, { from: "2026-11-06T23:00:00Z" });
      expect(queries).toHaveLength(1);
    });
  });

  describe("search params", () => {
    const allFilters =
      "/admin/audit?type=auth.login_failed&actor=1&subject=2&from=2026-11-01&to=2026-11-07";

    it("given filters in the search params, as after a reload or from a shared link, then the filters show them and the app sends them", async () => {
      const { queries } = fakeAdminAudit(aliceEvents);
      await openAuditPage({ path: allFilters });

      const { type, actor, subject, firstDay, lastDay } = filters();
      expect(selectedText(type)).toBe("Failed login");
      await waitFor(() => {
        expect(selectedText(actor)).toBe("admin");
      });
      expect(selectedText(subject)).toBe("alice");
      expect(firstDay).toHaveValue("2026-11-01");
      expect(lastDay).toHaveValue("2026-11-07");
      await waitFor(() => {
        expect(queries).toEqual([
          {
            type: "auth.login_failed",
            actor: "1",
            subject: "2",
            from: "2026-10-31T23:00:00Z",
            to: "2026-11-07T23:00:00Z",
          },
        ]);
      });
    });

    it("given the filters, when the admin picks them, then they go into the typed search params of the page", async () => {
      const user = userEvent.setup();
      fakeAdminAudit(aliceEvents);
      const { router } = await openAuditPage();
      const { type, actor, subject, firstDay, lastDay } = filters();
      await within(actor).findByRole("option", { name: "admin" });

      await user.selectOptions(type, "Failed login");
      await user.selectOptions(actor, "admin");
      await user.selectOptions(subject, "alice");
      await user.type(firstDay, "2026-11-01");
      await user.type(lastDay, "2026-11-07");

      await waitFor(() => {
        expect(router.state.location.search).toEqual({
          type: "auth.login_failed",
          actor: 1,
          subject: 2,
          from: "2026-11-01",
          to: "2026-11-07",
        });
      });
    });

    it("given filters, when the admin clears them, then the search params lose them and the page lists every event again", async () => {
      const user = userEvent.setup();
      const { queries } = fakeAdminAudit(aliceEvents);
      const { router } = await openAuditPage({
        path: "/admin/audit?subject=2&type=user.enabled",
      });
      expect((await eventRows()).map((row) => cellTexts(row)[1])).toEqual([
        "Account enabled",
      ]);

      await user.click(screen.getByRole("button", { name: "Clear filters" }));

      await waitFor(async () => {
        expect(await eventRows()).toHaveLength(6);
      });
      expect(router.state.location.search).toEqual({});
      expect(router.state.location.href).toBe("/admin/audit");
      expect(queries.at(-1)).toEqual({});
      const { type, actor, subject, firstDay, lastDay } = filters();
      expect(selectedText(type)).toBe("All types");
      expect(selectedText(actor)).toBe("All users");
      expect(selectedText(subject)).toBe("All users");
      expect(firstDay).toHaveValue("");
      expect(lastDay).toHaveValue("");
      expect(
        screen.queryByRole("button", { name: "Clear filters" }),
      ).not.toBeInTheDocument();
    });

    it("given a filter, when the admin picks every type again, then the search params lose it", async () => {
      const user = userEvent.setup();
      const { queries } = fakeAdminAudit(aliceEvents);
      const { router } = await openAuditPage({
        path: "/admin/audit?type=user.enabled",
      });

      await user.selectOptions(filters().type, "All types");

      await lastQueryIs(queries, {});
      expect(router.state.location.search).toEqual({});
    });

    it("given no filter, then the page offers no clearing", async () => {
      fakeAdminAudit(aliceEvents);
      await openAuditPage();

      await eventRows();
      expect(
        screen.queryByRole("button", { name: "Clear filters" }),
      ).not.toBeInTheDocument();
    });
  });

  describe("no events", () => {
    it("given filters that match nothing, then the page says so instead of the table", async () => {
      fakeAdminAudit(aliceEvents);
      await openAuditPage({ path: "/admin/audit?type=backup.restored" });

      expect(
        await screen.findByText("No event matches these filters."),
      ).toBeInTheDocument();
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });

    it("given an instance without events, then the page says so", async () => {
      fakeAdminAudit([]);
      await openAuditPage();

      expect(await screen.findByText("No event yet.")).toBeInTheDocument();
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });
  });

  describe("keyboard", () => {
    it("given the keyboard only, then the admin reaches each filter with Tab, in order, picks a type and users, types the days of the period and clears the filters", async () => {
      const user = userEvent.setup();
      const { queries } = fakeAdminAudit(aliceEvents);
      const { router } = await openAuditPage();
      const { type, actor, subject, firstDay, lastDay } = filters();
      await within(subject).findByRole("option", { name: "alice" });

      await tabTo(user, type);
      await user.selectOptions(type, "Failed login");
      await user.tab();
      expect(actor).toHaveFocus();
      await user.selectOptions(actor, "admin");
      await user.tab();
      expect(subject).toHaveFocus();
      await user.selectOptions(subject, "alice");
      await user.tab();
      expect(firstDay).toHaveFocus();
      await user.keyboard("2026-11-01");
      await user.tab();
      expect(lastDay).toHaveFocus();
      await user.keyboard("2026-11-07");

      await lastQueryIs(queries, {
        type: "auth.login_failed",
        actor: "1",
        subject: "2",
        from: "2026-10-31T23:00:00Z",
        to: "2026-11-07T23:00:00Z",
      });

      await user.tab();
      expect(
        screen.getByRole("button", { name: "Clear filters" }),
      ).toHaveFocus();
      await user.keyboard("{Enter}");

      await lastQueryIs(queries, {});
      expect(router.state.location.search).toEqual({});
    });

    it("given more events than a page, when the admin asks for more with the keyboard, then the next page loads", async () => {
      const user = userEvent.setup();
      const { queries } = fakeAdminAudit(aliceEvents, { pageSize: 4 });
      await openAuditPage();
      expect(await eventRows()).toHaveLength(4);

      await tabTo(
        user,
        screen.getByRole("button", { name: "Show more events" }),
      );
      await user.keyboard("{Enter}");

      await waitFor(async () => {
        expect(await eventRows()).toHaveLength(6);
      });
      expect(queries).toEqual([{}, { cursor: "4" }]);
    });
  });

  describe("translation", () => {
    const languages = [
      {
        lng: "en",
        title: "Audit log",
        columns: [
          "Time",
          "Type",
          "Actor",
          "Subject",
          "Client IP",
          "Occurrences",
        ],
        rows: [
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
          [
            "Nov 7, 2026, 1:00 PM",
            "Account enabled",
            "System",
            "alice",
            "",
            "",
          ],
          [
            "Nov 6, 2026, 1:00 PM",
            "Role changed",
            "Deleted user",
            "alice",
            "",
            "",
          ],
          ["Nov 5, 2026, 1:00 PM", "auth.passkey_added", "alice", "", "", ""],
        ],
        more: "Show more events",
        filters: {
          region: "Filters",
          type: "Type",
          actor: "Actor",
          subject: "Subject",
          firstDay: "First day",
          lastDay: "Last day",
          allTypes: "All types",
          categories: [
            "Authentication",
            "Account",
            "API token",
            "Import",
            "Data",
            "Block rule",
            "Backup",
            "Instance",
          ],
          allUsers: "All users",
          deletedUser: "Deleted user",
          loadingUsers: "Loading users…",
          userId: "User 7",
          clear: "Clear filters",
          lastDayBeforeFirst: "The last day cannot be before the first day.",
          firstDayAfterLast: "The first day cannot be after the last day.",
        },
        noMatch: "No event matches these filters.",
        empty: "No event yet.",
      },
      {
        lng: "fr",
        title: "Journal d'audit",
        columns: [
          "Date",
          "Type",
          "Auteur",
          "Concerné",
          "IP du client",
          "Occurrences",
        ],
        rows: [
          ["10 nov. 2026, 09:30", "Connexion", "alice", "", "198.51.100.7", ""],
          [
            "9 nov. 2026, 18:00",
            "Compte désactivé",
            "root",
            "alice",
            "192.0.2.20",
            "",
          ],
          [
            "8 nov. 2026, 08:00",
            "Échec de connexion",
            "",
            "alice",
            "203.0.113.7",
            "22 fois, la dernière le 8 nov. 2026, 08:09",
          ],
          ["7 nov. 2026, 13:00", "Compte activé", "Système", "alice", "", ""],
          [
            "6 nov. 2026, 13:00",
            "Rôle modifié",
            "Utilisateur supprimé",
            "alice",
            "",
            "",
          ],
          ["5 nov. 2026, 13:00", "auth.passkey_added", "alice", "", "", ""],
        ],
        more: "Afficher plus d'événements",
        filters: {
          region: "Filtres",
          type: "Type",
          actor: "Auteur",
          subject: "Concerné",
          firstDay: "Premier jour",
          lastDay: "Dernier jour",
          allTypes: "Tous les types",
          categories: [
            "Authentification",
            "Compte",
            "Jeton d'API",
            "Importation",
            "Données",
            "Règle de blocage",
            "Sauvegarde",
            "Instance",
          ],
          allUsers: "Tous les utilisateurs",
          deletedUser: "Utilisateur supprimé",
          loadingUsers: "Chargement des utilisateurs…",
          userId: "Utilisateur 7",
          clear: "Effacer les filtres",
          lastDayBeforeFirst:
            "Le dernier jour ne peut pas être avant le premier.",
          firstDayAfterLast:
            "Le premier jour ne peut pas être après le dernier.",
        },
        noMatch: "Aucun événement ne correspond à ces filtres.",
        empty: "Aucun événement pour l'instant.",
      },
    ];

    /** Opens the audit log in `lng`, at `path`. */
    async function openTranslatedPage(
      lng: string,
      heading: string,
      path?: string,
    ) {
      const i18n = await initI18n();
      await i18n.changeLanguage(lng);
      return openAuditPage({ heading, ...(path !== undefined && { path }) });
    }

    it.each(languages)(
      "given the app in $lng, then the page, its table and its more button are translated",
      async ({ lng, title, columns, rows, more }) => {
        fakeAdminAudit(aliceEvents, { pageSize: 4 });
        await openTranslatedPage(lng, title);

        const table = await screen.findByRole("table", { name: title });
        expect(
          within(table)
            .getAllByRole("columnheader")
            .map((header) => header.textContent),
        ).toEqual(columns);
        await userEvent
          .setup()
          .click(screen.getByRole("button", { name: more }));

        await waitFor(async () => {
          expect((await eventRows(title)).map(cellTexts)).toEqual(rows);
        });
      },
    );

    it.each(languages)(
      "given the app in $lng, then the filters, their choices and the error of the period are translated",
      async ({ lng, title, filters: labels }) => {
        const user = userEvent.setup();
        fakeAdminAudit(aliceEvents);
        await openTranslatedPage(
          lng,
          title,
          "/admin/audit?from=2026-11-07&subject=7",
        );

        const region = screen.getByRole("search", { name: labels.region });
        const type = within(region).getByRole("combobox", {
          name: labels.type,
        });
        expect(optionTexts(type)[0]).toBe(labels.allTypes);
        expect(optionGroups(type).map(([label]) => label)).toEqual(
          labels.categories,
        );
        const actor = within(region).getByRole("combobox", {
          name: labels.actor,
        });
        expect(optionTexts(actor)[0]).toBe(labels.allUsers);
        const subject = within(region).getByRole("combobox", {
          name: labels.subject,
        });
        await waitFor(() => {
          expect(selectedText(subject)).toBe(labels.deletedUser);
        });

        const firstDay = within(region).getByLabelText(labels.firstDay);
        const lastDay = within(region).getByLabelText(labels.lastDay);
        await user.type(lastDay, "2026-11-01");
        expect(lastDay).toHaveAccessibleDescription(labels.lastDayBeforeFirst);
        await user.clear(lastDay);
        await user.type(lastDay, "2026-11-09");
        await waitFor(() => {
          expect(firstDay).toHaveAttribute("max", "2026-11-09");
        });
        await user.clear(firstDay);
        await user.type(firstDay, "2026-11-10");
        expect(firstDay).toHaveAccessibleDescription(labels.firstDayAfterLast);
        expect(
          within(region).getByRole("button", { name: labels.clear }),
        ).toBeInTheDocument();
      },
    );

    it.each(languages)(
      "given the app in $lng and the users still loading, then a user filter of the search params says so",
      async ({ lng, title, filters: labels }) => {
        fakeAdminAudit(aliceEvents);
        server.use(
          http.get(adminUsersPath, async () => {
            await delay("infinite");
          }),
        );
        const i18n = await initI18n();
        await i18n.changeLanguage(lng);
        server.use(...fakeAuth({ user: admin, signedIn: true }));
        renderRoute("/admin/audit?actor=7");
        await screen.findByRole("heading", { level: 1, name: title });

        expect(
          selectedText(screen.getByRole("combobox", { name: labels.actor })),
        ).toBe(labels.loadingUsers);
      },
    );

    it.each(languages)(
      "given the app in $lng and the users that cannot be loaded, then a user filter of the search params shows by id",
      async ({ lng, title, filters: labels }) => {
        fakeAdminAudit(aliceEvents);
        server.use(
          http.get(adminUsersPath, () =>
            rejection({ status: 403, code: "forbidden" }),
          ),
        );
        const i18n = await initI18n();
        await i18n.changeLanguage(lng);
        server.use(...fakeAuth({ user: admin, signedIn: true }));
        renderRoute("/admin/audit?subject=7");
        await screen.findByRole("heading", { level: 1, name: title });

        await waitFor(() => {
          expect(
            selectedText(
              screen.getByRole("combobox", { name: labels.subject }),
            ),
          ).toBe(labels.userId);
        });
      },
    );

    it.each(languages)(
      "given the app in $lng, then the pages without events are translated",
      async ({ lng, title, filters: labels, noMatch, empty }) => {
        fakeAdminAudit([]);
        await openTranslatedPage(
          lng,
          title,
          "/admin/audit?type=backup.restored",
        );

        expect(await screen.findByText(noMatch)).toBeInTheDocument();
        await userEvent
          .setup()
          .click(screen.getByRole("button", { name: labels.clear }));
        expect(await screen.findByText(empty)).toBeInTheDocument();
      },
    );
  });
});
