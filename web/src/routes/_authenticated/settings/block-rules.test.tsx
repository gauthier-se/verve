import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { problemResponse } from "@/test/problem";
import {
  aberrantWeighIn,
  allBlockRules,
  blockRulesPath,
  fakeBlockRules,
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
});
