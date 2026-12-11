import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { problemResponse } from "@/test/problem";
import {
  aberrantWeighIn,
  allBlockRules,
  blockRulesPath,
  fakeBlockRules,
  healthAutoExportRule,
  weightFromMyFitnessPal,
} from "@/test/block-rules";
import { fakeMetrics, metricsPath } from "@/test/priorities";
import { renderRoute } from "@/test/render";
import { fakeAuth, member, server } from "@/test/server";

/** The current time of every test: the fixtures date from before. */
const now = new Date("2026-11-11T12:00:00Z");

/** Opens the block rules page for `member`, once it shows its heading. */
async function openBlockRulesPage(heading = "Block rules") {
  server.use(...fakeAuth({ user: member, signedIn: true }));
  const rendered = renderRoute("/settings/block-rules");
  await screen.findByRole("heading", { level: 1, name: heading });
  return rendered;
}

/** The rows of the table of rules, without its header, once it shows. */
async function ruleRows(name = "Block rules") {
  const table = await screen.findByRole("table", { name });
  return within(table).getAllByRole("row").slice(1);
}

/**
 * The texts of `element`, each text node trimmed, joined with a space, and
 * each run of whitespace, no-break spaces included, as a space.
 */
function texts(element: HTMLElement) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const parts: string[] = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text !== "") {
      parts.push(text);
    }
  }
  return parts.join(" ");
}

/**
 * The texts of the cells of `row`, in the order of the columns, without the
 * cell of its actions.
 */
function cellTexts(row: HTMLElement) {
  return within(row)
    .getAllByRole("cell")
    .filter((cell) => within(cell).queryByRole("button") === null)
    .map(texts);
}

/**
 * Opens the confirmation of the removal of the rule on `name`, and returns
 * it with its buttons.
 */
async function openRemoval(user: UserEvent, name: string) {
  await user.click(
    await screen.findByRole("button", { name: `Remove the rule on ${name}` }),
  );
  const dialog = await screen.findByRole("alertdialog", {
    name: `Remove the rule on ${name}?`,
  });
  return {
    dialog,
    cancel: within(dialog).getByRole("button", { name: "Cancel" }),
    confirm: within(dialog).getByRole("button", { name: "Remove rule" }),
  };
}

/** Waits until no dialog is open. */
async function dialogsClosed() {
  await waitFor(() => {
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("block rules page", () => {
  describe("table", () => {
    it("given rules, then the table lists them newest first, each with its translated level, its target, its time range in the timezone of the user or All time, its translated origin, the number of records it blocked and its creation date", async () => {
      fakeMetrics();
      fakeBlockRules();
      await openBlockRulesPage();

      const table = await screen.findByRole("table", { name: "Block rules" });
      expect(
        within(table)
          .getAllByRole("columnheader")
          .map((header) => header.textContent),
      ).toEqual([
        "Level",
        "Target",
        "Period",
        "Origin",
        "Blocked",
        "Created",
        "Actions",
      ]);
      expect((await ruleRows()).map(cellTexts)).toEqual([
        [
          "Source and type",
          "Weight From MyFitnessPal",
          "Jan 1, 2019 to Dec 31, 2021",
          "Manual",
          "1,284",
          "Nov 11, 2026",
        ],
        [
          "Type of data",
          "Heart rate",
          "Since Jan 1, 2026",
          "Manual",
          "0",
          "Nov 5, 2026",
        ],
        [
          "Source",
          "Health Auto Export",
          "All time",
          "From a deletion",
          "12,345",
          "Nov 4, 2026",
        ],
        [
          "Record",
          "Sample: Weight 150 kg Nov 3, 2026, 8:00 AM From Withings",
          "All time",
          "From a deletion",
          "2",
          "Nov 3, 2026",
        ],
        [
          "Record",
          "Workout: Running Oct 12, 2026, 6:00 PM to 6:45 PM From My watch",
          "All time",
          "From a deletion",
          "0",
          "Oct 13, 2026",
        ],
        [
          "Record",
          "Sample: Sleep Oct 1, 2026, 11:30 PM to Oct 2, 2026, 7:15 AM From My watch",
          "All time",
          "From a deletion",
          "1",
          "Oct 2, 2026",
        ],
        [
          "Type of data",
          "HKQuantityTypeIdentifierUVExposure",
          "Until Dec 31, 2024",
          "Manual",
          "30",
          "Sep 1, 2026",
        ],
      ]);
    });

    it("given a record rule on a quantity sample, then its target shows the value in the canonical unit of its type", async () => {
      fakeMetrics();
      fakeBlockRules([
        {
          ...aberrantWeighIn,
          record: {
            kind: "sample",
            type: "heart_rate",
            start: "2026-11-03T07:00:00Z",
            end: "2026-11-03T07:00:00Z",
            value: 212.5,
          },
        },
      ]);
      await openBlockRulesPage();

      expect((await ruleRows()).map((row) => cellTexts(row)[1])).toEqual([
        "Sample: Heart rate 212.5 count/min Nov 3, 2026, 8:00 AM From Withings",
      ]);
    });

    it.each([
      { case: "the rules", path: blockRulesPath },
      { case: "the types of data", path: metricsPath },
    ])(
      "given $case cannot be loaded, then the page says so",
      async ({ path }) => {
        fakeMetrics();
        fakeBlockRules();
        server.use(
          http.get(path, () =>
            problemResponse({
              title: "Internal Server Error",
              status: 500,
              code: "internal",
            }),
          ),
        );
        await openBlockRulesPage();

        expect(await screen.findByRole("alert")).toHaveTextContent(
          "Something went wrong. Try again.",
        );
        expect(screen.queryByRole("table")).not.toBeInTheDocument();
      },
    );
  });

  describe("pages", () => {
    it("given more rules than a page, when the user asks for more, then the next page loads from nextCursor below the first", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      const { cursors } = fakeBlockRules(allBlockRules, { pageSize: 4 });
      await openBlockRulesPage();

      expect(await ruleRows()).toHaveLength(4);
      await user.click(screen.getByRole("button", { name: "Show more" }));

      expect(await screen.findByText("Until Dec 31, 2024")).toBeInTheDocument();
      expect((await ruleRows()).map((row) => cellTexts(row)[1])).toEqual([
        "Weight From MyFitnessPal",
        "Heart rate",
        "Health Auto Export",
        "Sample: Weight 150 kg Nov 3, 2026, 8:00 AM From Withings",
        "Workout: Running Oct 12, 2026, 6:00 PM to 6:45 PM From My watch",
        "Sample: Sleep Oct 1, 2026, 11:30 PM to Oct 2, 2026, 7:15 AM From My watch",
        "HKQuantityTypeIdentifierUVExposure",
      ]);
      expect(cursors).toEqual([undefined, "4"]);
      expect(
        screen.queryByRole("button", { name: "Show more" }),
      ).not.toBeInTheDocument();
    });

    it("given a single page of rules, then the page does not offer more", async () => {
      fakeMetrics();
      fakeBlockRules();
      await openBlockRulesPage();

      expect(await ruleRows()).toHaveLength(allBlockRules.length);
      expect(
        screen.queryByRole("button", { name: "Show more" }),
      ).not.toBeInTheDocument();
    });
  });

  describe("empty state", () => {
    it("given a user without rules, then the page explains what a rule does and offers to create one", async () => {
      fakeMetrics();
      fakeBlockRules([]);
      await openBlockRulesPage();

      const empty = await screen.findByRole("region", {
        name: "No block rules yet",
      });
      expect(empty).toHaveTextContent(
        "A block rule keeps data out of Verve: every import drops the data of a source, of a type of data, or of a type from one source, over all time or a period. Deleting data can also create one.",
      );
      expect(
        within(empty).getByRole("button", { name: "Create a rule" }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });
  });
  describe("removal", () => {
    it("given rules, then the remove action of each names what the rule matches", async () => {
      fakeMetrics();
      fakeBlockRules();
      await openBlockRulesPage();

      const rows = await ruleRows();
      expect(
        rows.map((row) =>
          within(row).getByRole("button").getAttribute("aria-label"),
        ),
      ).toEqual([
        "Remove the rule on Weight from MyFitnessPal",
        "Remove the rule on Heart rate",
        "Remove the rule on Health Auto Export",
        "Remove the rule on Weight on Nov 3, 2026, 8:00 AM",
        "Remove the rule on Running on Oct 12, 2026, 6:00 PM",
        "Remove the rule on Sleep on Oct 1, 2026, 11:30 PM",
        "Remove the rule on HKQuantityTypeIdentifierUVExposure",
      ]);
    });

    it("given a rule, when the user removes it, then a confirmation explains that no data comes back and that data returns only with an import that holds it, and on confirmation the app sends the removal and the list no longer shows the rule", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      const { removedIds } = fakeBlockRules();
      await openBlockRulesPage();

      const { dialog, confirm } = await openRemoval(
        user,
        "Weight from MyFitnessPal",
      );
      expect(dialog).toHaveTextContent(
        "From the next import, Verve stores this data again. Removing the rule brings no data back: the data returns only with an import that holds it, such as a new import of an Apple Health export (XML), since Health Auto Export only resends recent data.",
      );
      await user.click(confirm);

      await dialogsClosed();
      expect(removedIds).toEqual([weightFromMyFitnessPal.id]);
      expect((await ruleRows()).map((row) => cellTexts(row)[1])).toEqual([
        "Heart rate",
        "Health Auto Export",
        "Sample: Weight 150 kg Nov 3, 2026, 8:00 AM From Withings",
        "Workout: Running Oct 12, 2026, 6:00 PM to 6:45 PM From My watch",
        "Sample: Sleep Oct 1, 2026, 11:30 PM to Oct 2, 2026, 7:15 AM From My watch",
        "HKQuantityTypeIdentifierUVExposure",
      ]);
    });

    it("given the last rule, when the user removes it, then the page explains what a rule does", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeBlockRules([healthAutoExportRule]);
      await openBlockRulesPage();

      const { confirm } = await openRemoval(user, "Health Auto Export");
      await user.click(confirm);

      expect(
        await screen.findByRole("region", { name: "No block rules yet" }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });

    it("given the confirmation, when the user cancels it, then nothing is sent and the rule stays", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      const { removedIds } = fakeBlockRules();
      await openBlockRulesPage();

      const { cancel } = await openRemoval(user, "Health Auto Export");
      await user.click(cancel);

      await dialogsClosed();
      expect(removedIds).toEqual([]);
      expect(await ruleRows()).toHaveLength(allBlockRules.length);
    });

    it.each([
      {
        status: 404,
        code: "not_found",
        message: "This item no longer exists. Reload the page.",
      },
      {
        status: 500,
        code: "internal",
        message: "Something went wrong. Try again.",
      },
    ])(
      "given the removal answers $status $code, then the confirmation stays open with the translated message, and the rule stays",
      async ({ status, code, message }) => {
        const user = userEvent.setup();
        fakeMetrics();
        fakeBlockRules();
        server.use(
          http.delete(`${blockRulesPath}/:id`, () =>
            problemResponse({ title: "Error", status, code }),
          ),
        );
        await openBlockRulesPage();

        const { dialog, confirm, cancel } = await openRemoval(
          user,
          "Health Auto Export",
        );
        await user.click(confirm);

        expect(await within(dialog).findByRole("alert")).toHaveTextContent(
          message,
        );
        expect(dialog).toBeInTheDocument();
        await user.click(cancel);
        await dialogsClosed();
        expect(await ruleRows()).toHaveLength(allBlockRules.length);
      },
    );
  });
});
