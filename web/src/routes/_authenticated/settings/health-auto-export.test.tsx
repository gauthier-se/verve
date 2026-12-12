import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CurrentUser } from "@/api/generated";
import {
  automationsPath,
  eventsAutomation,
  fakeAutomations,
  metricsAutomation,
  sleepAutomation,
} from "@/test/hae-automations";
import { problemResponse } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { fakeAuth, member, server } from "@/test/server";

/** The current time of every test: the fixtures date from shortly before. */
const now = new Date("2026-11-11T12:00:00Z");

/** Opens the Health Auto Export page for `user`, once it shows its heading. */
async function openPage(user: CurrentUser = member) {
  server.use(...fakeAuth({ user, signedIn: true }));
  const rendered = renderRoute("/settings/health-auto-export");
  await screen.findByRole("heading", { level: 1, name: "Health Auto Export" });
  return rendered;
}

/** The rows of the table of automations, without its header. */
async function automationRows() {
  const table = await screen.findByRole("table", {
    name: "Health Auto Export",
  });
  return within(table).getAllByRole("row").slice(1);
}

/** The row of the automation named `name` in the table of automations. */
async function findAutomationRow(name: string) {
  const row = (await automationRows()).find(
    (candidate) => within(candidate).queryByText(name) !== null,
  );
  if (row === undefined) {
    throw new Error(`no row for the automation ${name}`);
  }
  return row;
}

/** The texts of the cells of `row`, in the order of the columns. */
function cellTexts(row: HTMLElement) {
  return within(row)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Health Auto Export page", () => {
  describe("automations", () => {
    it("given automations, then a table lists each with its name, its last request and its last data in the timezone of the user, newest request first", async () => {
      fakeAutomations();
      await openPage();

      const table = await screen.findByRole("table", {
        name: "Health Auto Export",
      });
      expect(
        within(table)
          .getAllByRole("columnheader")
          .map((header) => header.textContent),
      ).toEqual(["Automation", "Last request", "Last data", "Actions"]);
      expect((await automationRows()).map(cellTexts)).toEqual([
        [
          "Verve metrics",
          "Nov 11, 2026, 11:00 AM",
          "Nov 11, 2026, 11:00 AM",
          "Forget",
        ],
        [
          "Verve sleep",
          "Nov 11, 2026, 9:15 AM",
          "Nov 10, 2026, 9:15 AM",
          "Forget",
        ],
        ["Verve events", "Nov 10, 2026, 8:00 PM", "No data yet", "Forget"],
      ]);
    });

    it("given a user in another timezone, then the last request and the last data are in their timezone, not in the one of the browser", async () => {
      fakeAutomations([sleepAutomation]);
      await openPage({ ...member, timezone: "Asia/Tokyo" });

      expect(cellTexts(await findAutomationRow("Verve sleep"))).toEqual([
        "Verve sleep",
        "Nov 11, 2026, 5:15 PM",
        "Nov 10, 2026, 5:15 PM",
        "Forget",
      ]);
    });

    it("given an automation whose requests had no name, then its row says that it is unnamed", async () => {
      fakeAutomations([{ ...metricsAutomation, name: "" }]);
      await openPage();

      const [row] = await automationRows();
      expect(row && cellTexts(row)[0]).toBe("Unnamed automation");
      expect(
        within(row as HTMLElement).getByRole("button", {
          name: "Forget Unnamed automation",
        }),
      ).toBeInTheDocument();
    });

    it("given the automations cannot be loaded, then the page says so", async () => {
      server.use(
        http.get(automationsPath, () =>
          problemResponse({
            title: "Internal Server Error",
            status: 500,
            code: "internal",
          }),
        ),
      );
      await openPage();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Something went wrong. Try again.",
      );
    });
  });

  describe("forgetting", () => {
    it("given an automation, when the user forgets it and confirms, then the confirmation explains that an active automation comes back, the app forgets it and the list no longer shows it", async () => {
      const user = userEvent.setup();
      const { forgotten } = fakeAutomations();
      await openPage();

      await user.click(
        within(await findAutomationRow("Verve sleep")).getByRole("button", {
          name: "Forget Verve sleep",
        }),
      );
      const dialog = await screen.findByRole("alertdialog", {
        name: "Forget Verve sleep?",
      });
      expect(dialog).toHaveAccessibleDescription(
        "Verve stops listing this automation. If it is still active in Health Auto Export, it comes back with its next request.",
      );
      await user.click(
        within(dialog).getByRole("button", { name: "Forget automation" }),
      );

      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      expect(forgotten).toEqual([sleepAutomation.id]);
      await waitFor(async () => {
        expect(
          (await automationRows()).map((row) => cellTexts(row)[0]),
        ).toEqual(["Verve metrics", "Verve events"]);
      });
    });

    it("given the confirmation, when the user cancels, then nothing is forgotten", async () => {
      const user = userEvent.setup();
      const { forgotten } = fakeAutomations();
      await openPage();

      await user.click(
        within(await findAutomationRow("Verve events")).getByRole("button", {
          name: "Forget Verve events",
        }),
      );
      const dialog = await screen.findByRole("alertdialog");
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      expect(forgotten).toEqual([]);
      expect(await findAutomationRow("Verve events")).toBeInTheDocument();
    });

    it("given forgetting fails, then the confirmation says so and stays open", async () => {
      const user = userEvent.setup();
      fakeAutomations([eventsAutomation]);
      server.use(
        http.delete(`${automationsPath}/:id`, () =>
          problemResponse({
            title: "Internal Server Error",
            status: 500,
            code: "internal",
          }),
        ),
      );
      await openPage();

      await user.click(
        within(await findAutomationRow("Verve events")).getByRole("button", {
          name: "Forget Verve events",
        }),
      );
      const dialog = await screen.findByRole("alertdialog");
      await user.click(
        within(dialog).getByRole("button", { name: "Forget automation" }),
      );

      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        "Something went wrong. Try again.",
      );
      expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    });
  });

  describe("connection", () => {
    it("given a user without automations, then the page explains what Health Auto Export does and offers the wizard, without a table", async () => {
      fakeAutomations([]);
      await openPage();

      const region = await screen.findByRole("region", {
        name: "No automation yet",
      });
      expect(region).toHaveTextContent(
        "Health Auto Export is an iPhone app whose automations send your Apple Health data to Verve on a schedule, so that your dashboard stays up to date without manual exports. Connect it in a few steps: Verve creates its token and shows what to enter in the app.",
      );
      expect(
        within(region).getByRole("button", {
          name: "Connect Health Auto Export",
        }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });

    it("given automations, then the page still offers the wizard", async () => {
      fakeAutomations();
      await openPage();

      await automationRows();
      expect(
        screen.getByRole("button", { name: "Connect Health Auto Export" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("region", { name: "No automation yet" }),
      ).not.toBeInTheDocument();
    });
  });
});
