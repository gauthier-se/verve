import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { CurrentUser } from "@/api/generated";
import { renderRoute } from "@/test/render";
import { fakeAuth, member, server } from "@/test/server";
import {
  currentSession,
  fakeSessions,
  iPhoneSession,
  unknownSession,
} from "@/test/sessions";

/** Opens the sessions page for `user`, once it shows its heading. */
async function openSessionsPage(user: CurrentUser = member) {
  server.use(...fakeAuth({ user, signedIn: true }));
  const rendered = renderRoute("/settings/sessions");
  await screen.findByRole("heading", { level: 1, name: "Sessions" });
  return rendered;
}

/** The rows of the table of sessions, without its header row. */
async function sessionRows() {
  const table = await screen.findByRole("table", { name: "Sessions" });
  return within(table).getAllByRole("row").slice(1);
}

/** The row of the session whose browser is `browser`. */
async function findSessionRow(browser: string) {
  const row = (await sessionRows()).find(
    (candidate) => within(candidate).queryByText(browser) !== null,
  );
  if (row === undefined) {
    throw new Error(`no row for the session of ${browser}`);
  }
  return row;
}

/** The texts of the cells of `row`, in the order of the columns. */
function cellTexts(row: HTMLElement) {
  return within(row)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);
}

describe("sessions page", () => {
  describe("table", () => {
    it("given sessions, then a table shows the browser, device, method, client IP and last activity of each in the timezone of the user, in the order of the API", async () => {
      fakeSessions([currentSession, iPhoneSession, unknownSession]);
      await openSessionsPage();

      const table = await screen.findByRole("table", { name: "Sessions" });
      expect(
        within(table)
          .getAllByRole("columnheader")
          .map((header) => header.textContent),
      ).toEqual([
        "Browser",
        "Device",
        "Method",
        "Client IP",
        "Last activity",
        "Actions",
      ]);
      expect((await sessionRows()).map(cellTexts)).toEqual([
        [
          "FirefoxCurrent session",
          "Mac",
          "Password",
          "192.0.2.20",
          "Nov 11, 2026, 12:58 PM",
          "Revoke",
        ],
        [
          "Safari",
          "iPhone",
          "Password",
          "198.51.100.7",
          "Nov 10, 2026, 9:30 AM",
          "Revoke",
        ],
        [
          "Unknown",
          "Unknown",
          "Password",
          "Unknown",
          "Oct 2, 2026, 6:05 PM",
          "Revoke",
        ],
      ]);
    });

    it("given a user in another timezone, then the last activity is in their timezone, not in the one of the browser", async () => {
      fakeSessions([currentSession, iPhoneSession]);
      await openSessionsPage({ ...member, timezone: "Asia/Tokyo" });

      expect(cellTexts(await findSessionRow("Safari"))[4]).toBe(
        "Nov 10, 2026, 5:30 PM",
      );
    });
  });

  describe("current session", () => {
    it("given the current session, then its row is labeled as the current session in text, and no other row is", async () => {
      fakeSessions([iPhoneSession, currentSession]);
      await openSessionsPage();

      expect(
        within(await findSessionRow("Firefox")).getByText("Current session"),
      ).toBeInTheDocument();
      expect(
        within(await findSessionRow("Safari")).queryByText("Current session"),
      ).not.toBeInTheDocument();
    });
  });
});
