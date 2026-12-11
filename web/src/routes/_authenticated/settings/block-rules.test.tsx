import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BlockRule, DeletionPreview } from "@/api/generated";
import { initI18n } from "@/i18n";
import { problemResponse } from "@/test/problem";
import {
  aberrantWeighIn,
  allBlockRules,
  blockRulesPath,
  fakeBlockRules,
  healthAutoExportRule,
  heartRateSince2026,
  weightFromMyFitnessPal,
} from "@/test/block-rules";
import { fakeMetrics, metricsPath } from "@/test/priorities";
import { renderRoute } from "@/test/render";
import { fakeAuth, member, server } from "@/test/server";
import {
  deletionPreviewPath,
  fakeDeletionPreview,
  fakeSources,
} from "@/test/sources";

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

/**
 * Opens the creation of a rule from the button `within` holds, the page by
 * default, and returns the dialog with its fields once its sources show.
 */
async function openCreation(user: UserEvent, container?: HTMLElement) {
  const scope = container === undefined ? screen : within(container);
  await user.click(await scope.findByRole("button", { name: "Create a rule" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Create a block rule",
  });
  const source = within(dialog).getByRole("combobox", { name: "Source" });
  await within(source).findByRole("option", { name: "Withings" });
  return {
    dialog,
    source,
    type: within(dialog).getByRole("combobox", { name: "Type of data" }),
    firstDay: within(dialog).getByLabelText("First day"),
    lastDay: within(dialog).getByLabelText("Last day"),
    deleteExisting: within(dialog).getByRole("checkbox", {
      name: /^Also delete the existing data/,
    }),
    cancel: within(dialog).getByRole("button", { name: "Cancel" }),
    submit: within(dialog).getByRole("button", { name: "Create rule" }),
  };
}

/** The names of the options of `select`, in their order. */
function optionNames(select: HTMLElement) {
  return within(select)
    .getAllByRole("option")
    .map((option) => option.textContent);
}

/** Moves the focus with Tab until it reaches `target`. */
async function tabTo(user: UserEvent, target: HTMLElement) {
  for (let i = 0; i < 40 && document.activeElement !== target; i++) {
    await user.tab();
  }
  expect(target).toHaveFocus();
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

    it("given more rules than a page, when the user removes every rule of the first page, then the page offers the next one instead of saying that there is none", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeBlockRules([healthAutoExportRule, heartRateSince2026], {
        pageSize: 1,
      });
      await openBlockRulesPage();

      const { confirm } = await openRemoval(user, "Health Auto Export");
      await user.click(confirm);
      await dialogsClosed();

      expect(
        screen.queryByRole("region", { name: "No block rules yet" }),
      ).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Show more" }));
      expect((await ruleRows()).map((row) => cellTexts(row)[1])).toEqual([
        "Heart rate",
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
  describe("creation", () => {
    /** What deleting the weight of the scale would remove. */
    const weightPreview: DeletionPreview = {
      samples: 1_284,
      workouts: 0,
      period: { start: "2018-12-31T23:30:00Z", end: "2021-12-31T22:30:00Z" },
    };

    it("given the creation dialog, then it asks a source among the sources by display name, a type among the types of data by name, and an optional first and last day", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeSources();
      fakeBlockRules();
      fakeDeletionPreview(weightPreview);
      await openBlockRulesPage();

      const { dialog, source, type, firstDay, lastDay } =
        await openCreation(user);

      expect(dialog).toHaveAccessibleDescription(
        "Every import drops the data that the rule matches, from the next one.",
      );
      expect(optionNames(source)).toEqual([
        "Any source",
        "Alex's iPhone",
        "Health",
        "Health Auto Export",
        "My watch",
        "Withings",
      ]);
      expect(source).toHaveValue("");
      expect(optionNames(type)).toEqual([
        "Any type of data",
        "Heart rate",
        "HKQuantityTypeIdentifierUVExposure",
        "Sleep",
        "Steps",
        "Weight",
      ]);
      expect(type).toHaveValue("");
      expect(firstDay).toHaveValue("");
      expect(firstDay).not.toBeRequired();
      expect(lastDay).toHaveValue("");
      expect(lastDay).not.toBeRequired();
    });

    it("given neither a source nor a type, then the rule cannot be confirmed, and once a type is chosen it can", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeSources();
      const { creations } = fakeBlockRules();
      fakeDeletionPreview(weightPreview);
      await openBlockRulesPage();

      const { dialog, type, submit } = await openCreation(user);

      expect(submit).toBeDisabled();
      expect(submit).toHaveAccessibleDescription(
        "Choose a source, a type of data, or both.",
      );
      await user.click(submit);
      expect(creations).toEqual([]);
      expect(dialog).toBeInTheDocument();

      await user.selectOptions(type, "Weight");
      expect(submit).toBeEnabled();
    });

    it("given a source, a type and days, when the user confirms, then the app sends the rule from the start of the first day to the start of the day after the last in the timezone of the user, without deleting the existing data, and the list shows the new rule first", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeSources();
      const { creations } = fakeBlockRules();
      fakeDeletionPreview(weightPreview);
      await openBlockRulesPage();

      const { source, type, firstDay, lastDay, deleteExisting, submit } =
        await openCreation(user);
      await user.selectOptions(source, "Withings");
      await user.selectOptions(type, "Weight");
      await user.type(firstDay, "2019-01-01");
      await user.type(lastDay, "2021-12-31");
      expect(deleteExisting).not.toBeChecked();
      await user.click(submit);

      await dialogsClosed();
      expect(creations).toEqual([
        {
          sourceId: 4,
          type: "body_mass",
          from: "2018-12-31T23:00:00Z",
          to: "2021-12-31T23:00:00Z",
          deleteExisting: false,
        },
      ]);
      const rows = await ruleRows();
      expect(rows).toHaveLength(allBlockRules.length + 1);
      expect(rows.map(cellTexts)[0]).toEqual([
        "Source and type",
        "Weight From Withings",
        "Jan 1, 2019 to Dec 31, 2021",
        "Manual",
        "0",
        "Nov 11, 2026",
      ]);
    });

    it("given only a type, when the user asks to delete the existing data too and confirms, then the app sends the type without a source nor days, and deleteExisting", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeSources();
      const { creations } = fakeBlockRules();
      fakeDeletionPreview(weightPreview);
      await openBlockRulesPage();

      const { type, deleteExisting, submit } = await openCreation(user);
      await user.selectOptions(type, "Steps");
      await user.click(deleteExisting);
      await user.click(submit);

      await dialogsClosed();
      expect(creations).toEqual([{ type: "step_count", deleteExisting: true }]);
      expect((await ruleRows()).map(cellTexts)[0]).toEqual([
        "Type of data",
        "Steps",
        "All time",
        "Manual",
        "0",
        "Nov 11, 2026",
      ]);
    });

    it("given a user without rules, when the user creates one from the explanation, then the table shows it", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeSources();
      fakeBlockRules([]);
      fakeDeletionPreview(weightPreview);
      await openBlockRulesPage();

      const empty = await screen.findByRole("region", {
        name: "No block rules yet",
      });
      const { source, submit } = await openCreation(user, empty);
      await user.selectOptions(source, "Health Auto Export");
      await user.click(submit);

      await dialogsClosed();
      expect((await ruleRows()).map(cellTexts)).toEqual([
        [
          "Source",
          "Health Auto Export",
          "All time",
          "Manual",
          "0",
          "Nov 11, 2026",
        ],
      ]);
    });

    it("given the creation dialog, when the user cancels it, then nothing is sent", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeSources();
      const { creations } = fakeBlockRules();
      fakeDeletionPreview(weightPreview);
      await openBlockRulesPage();

      const { type, cancel } = await openCreation(user);
      await user.selectOptions(type, "Weight");
      await user.click(cancel);

      await dialogsClosed();
      expect(creations).toEqual([]);
      expect(await ruleRows()).toHaveLength(allBlockRules.length);
    });

    it("given a last day before the first, then the dialog says why, and the rule cannot be confirmed", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeSources();
      const { creations } = fakeBlockRules();
      fakeDeletionPreview(weightPreview);
      await openBlockRulesPage();

      const { type, firstDay, lastDay, submit } = await openCreation(user);
      await user.selectOptions(type, "Weight");
      await user.type(firstDay, "2021-12-31");
      expect(lastDay).toHaveAttribute("min", "2021-12-31");
      await user.type(lastDay, "2019-01-01");

      expect(lastDay).toHaveAttribute("aria-invalid", "true");
      expect(lastDay).toHaveAccessibleDescription(
        "The last day cannot be before the first.",
      );
      expect(submit).toBeDisabled();
      await user.click(submit);
      expect(creations).toEqual([]);
    });

    describe("existing data", () => {
      it("given a scope, then the dialog asks whether to delete its existing data with the counts and the period of its preview, in the timezone of the user", async () => {
        const user = userEvent.setup();
        fakeMetrics();
        fakeSources();
        fakeBlockRules();
        const { previews } = fakeDeletionPreview(weightPreview);
        await openBlockRulesPage();

        const { source, type, firstDay, lastDay, deleteExisting } =
          await openCreation(user);
        expect(deleteExisting).toHaveAccessibleDescription(
          "Choose a source or a type of data to count its existing data.",
        );
        await user.selectOptions(source, "Withings");
        await user.selectOptions(type, "Weight");
        await user.type(firstDay, "2019-01-01");
        await user.type(lastDay, "2021-12-31");

        await waitFor(() => {
          expect(deleteExisting).toHaveAccessibleDescription(
            "Deletes 1,284 samples recorded between 2019 and 2021. A deletion cannot be undone.",
          );
        });
        expect(previews.at(-1)).toEqual({
          sourceId: 4,
          type: "body_mass",
          from: "2018-12-31T23:00:00Z",
          to: "2021-12-31T23:00:00Z",
        });
      });

      it.each([
        {
          case: "samples and workouts over years",
          preview: { ...weightPreview, workouts: 3 },
          description:
            "Deletes 1,284 samples and 3 workouts recorded between 2019 and 2021. A deletion cannot be undone.",
        },
        {
          case: "workouts only",
          preview: { ...weightPreview, samples: 0, workouts: 1 },
          description:
            "Deletes 1 workout recorded between 2019 and 2021. A deletion cannot be undone.",
        },
        {
          case: "a sample of one year",
          preview: {
            samples: 1,
            workouts: 0,
            period: {
              start: "2026-11-03T07:00:00Z",
              end: "2026-11-03T07:00:00Z",
            },
          },
          description:
            "Deletes 1 sample recorded in 2026. A deletion cannot be undone.",
        },
        {
          case: "no data",
          preview: { samples: 0, workouts: 0 },
          description: "No data matches this rule yet.",
        },
      ])(
        "given a preview of $case, then the deletion of the existing data says so",
        async ({ preview, description }) => {
          const user = userEvent.setup();
          fakeMetrics();
          fakeSources();
          fakeBlockRules();
          const { previews } = fakeDeletionPreview(preview);
          await openBlockRulesPage();

          const { source, deleteExisting } = await openCreation(user);
          await user.selectOptions(source, "My watch");

          await waitFor(() => {
            expect(deleteExisting).toHaveAccessibleDescription(description);
          });
          expect(previews.at(-1)).toEqual({ sourceId: 1 });
        },
      );

      it("given the preview fails, then the dialog shows its translated message", async () => {
        const user = userEvent.setup();
        fakeMetrics();
        fakeSources();
        fakeBlockRules();
        server.use(
          http.post(deletionPreviewPath, () =>
            problemResponse({
              title: "Conflict",
              status: 409,
              code: "merge_in_progress",
            }),
          ),
        );
        await openBlockRulesPage();

        const { dialog, source } = await openCreation(user);
        await user.selectOptions(source, "My watch");

        expect(await within(dialog).findByRole("alert")).toHaveTextContent(
          "A merge of sources is in progress. Wait until it ends, then try again.",
        );
      });
    });

    describe("errors", () => {
      it.each([
        {
          status: 409,
          code: "block_rule_exists",
          message: "You already have a rule for this data and this period.",
        },
        {
          status: 409,
          code: "merge_in_progress",
          message:
            "A merge of sources is in progress. Wait until it ends, then try again.",
        },
        {
          status: 422,
          code: "validation_failed",
          message:
            "Verve could not accept this request. Reload the page and try again.",
        },
        {
          status: 404,
          code: "not_found",
          message: "This item no longer exists. Reload the page.",
        },
      ])(
        "given the creation answers $status $code, then the dialog stays open with the translated message, and the list is unchanged",
        async ({ status, code, message }) => {
          const user = userEvent.setup();
          fakeMetrics();
          fakeSources();
          fakeBlockRules();
          fakeDeletionPreview(weightPreview);
          server.use(
            http.post(blockRulesPath, () =>
              problemResponse({ title: "Error", status, code }),
            ),
          );
          await openBlockRulesPage();

          const { dialog, type, submit, cancel } = await openCreation(user);
          await user.selectOptions(type, "Weight");
          await user.click(submit);

          expect(await within(dialog).findByRole("alert")).toHaveTextContent(
            message,
          );
          expect(dialog).toBeInTheDocument();
          await user.click(cancel);
          await dialogsClosed();
          expect(await ruleRows()).toHaveLength(allBlockRules.length);
        },
      );

      it("given a rule equal to one the user has, when the user confirms it, then the dialog says that the rule exists", async () => {
        const user = userEvent.setup();
        fakeMetrics();
        fakeSources();
        const { creations } = fakeBlockRules();
        fakeDeletionPreview(weightPreview);
        await openBlockRulesPage();

        const { dialog, type, firstDay, submit } = await openCreation(user);
        await user.selectOptions(type, "Heart rate");
        await user.type(firstDay, "2026-01-01");
        await user.click(submit);

        expect(await within(dialog).findByRole("alert")).toHaveTextContent(
          "You already have a rule for this data and this period.",
        );
        expect(creations).toEqual([
          {
            type: "heart_rate",
            from: "2025-12-31T23:00:00Z",
            deleteExisting: false,
          },
        ]);
      });
    });
  });
  describe("keyboard", () => {
    it("given the keyboard only, when the user removes a rule and confirms with Enter, then the removal is sent and the focus moves to the heading of the page", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      const { removedIds } = fakeBlockRules();
      await openBlockRulesPage();

      await tabTo(
        user,
        await screen.findByRole("button", {
          name: "Remove the rule on Heart rate",
        }),
      );
      await user.keyboard("{Enter}");
      const dialog = await screen.findByRole("alertdialog", {
        name: "Remove the rule on Heart rate?",
      });
      await tabTo(
        user,
        within(dialog).getByRole("button", { name: "Remove rule" }),
      );
      await user.keyboard("{Enter}");

      await dialogsClosed();
      expect(removedIds).toEqual([heartRateSince2026.id]);
      await waitFor(() => {
        expect(
          screen.getByRole("heading", { level: 1, name: "Block rules" }),
        ).toHaveFocus();
      });
    });

    it("given the keyboard only, when the user opens a removal and presses Escape, then nothing is sent and the focus returns to its remove action", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      const { removedIds } = fakeBlockRules();
      await openBlockRulesPage();

      const remove = await screen.findByRole("button", {
        name: "Remove the rule on Heart rate",
      });
      await tabTo(user, remove);
      await user.keyboard("{Enter}");
      await screen.findByRole("alertdialog", {
        name: "Remove the rule on Heart rate?",
      });
      await user.keyboard("{Escape}");

      await dialogsClosed();
      expect(removedIds).toEqual([]);
      await waitFor(() => {
        expect(remove).toHaveFocus();
      });
    });

    it("given the keyboard only, when the user opens the creation, picks a type, types the days, checks the deletion of the existing data with Space and confirms with Enter, then the rule is sent and the focus returns to the create button", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeSources();
      const { creations } = fakeBlockRules();
      fakeDeletionPreview({ samples: 0, workouts: 0 });
      await openBlockRulesPage();

      const create = await screen.findByRole("button", {
        name: "Create a rule",
      });
      await tabTo(user, create);
      await user.keyboard("{Enter}");
      const dialog = await screen.findByRole("dialog", {
        name: "Create a block rule",
      });
      const type = within(dialog).getByRole("combobox", {
        name: "Type of data",
      });
      await tabTo(user, type);
      await user.selectOptions(type, "Sleep");
      const firstDay = within(dialog).getByLabelText("First day");
      await tabTo(user, firstDay);
      await user.keyboard("2026-01-01");
      const lastDay = within(dialog).getByLabelText("Last day");
      await tabTo(user, lastDay);
      await user.keyboard("2026-06-30");
      await tabTo(
        user,
        within(dialog).getByRole("checkbox", {
          name: /^Also delete the existing data/,
        }),
      );
      await user.keyboard(" ");
      await tabTo(
        user,
        within(dialog).getByRole("button", { name: "Create rule" }),
      );
      await user.keyboard("{Enter}");

      await dialogsClosed();
      expect(creations).toEqual([
        {
          type: "sleep_analysis",
          from: "2025-12-31T23:00:00Z",
          to: "2026-06-30T22:00:00Z",
          deleteExisting: true,
        },
      ]);
      await waitFor(() => {
        expect(create).toHaveFocus();
      });
    });

    it("given the keyboard only and no rule, when the user creates one from the explanation, then the focus moves to the heading of the page, since the explanation leaves it", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeSources();
      fakeBlockRules([]);
      fakeDeletionPreview({ samples: 0, workouts: 0 });
      await openBlockRulesPage();

      await tabTo(
        user,
        await screen.findByRole("button", { name: "Create a rule" }),
      );
      await user.keyboard("{Enter}");
      const dialog = await screen.findByRole("dialog", {
        name: "Create a block rule",
      });
      const source = within(dialog).getByRole("combobox", { name: "Source" });
      await within(source).findByRole("option", { name: "Withings" });
      await tabTo(user, source);
      await user.selectOptions(source, "Withings");
      await tabTo(
        user,
        within(dialog).getByRole("button", { name: "Create rule" }),
      );
      await user.keyboard("{Enter}");

      await dialogsClosed();
      expect(await ruleRows()).toHaveLength(1);
      await waitFor(() => {
        expect(
          screen.getByRole("heading", { level: 1, name: "Block rules" }),
        ).toHaveFocus();
      });
    });

    it("given the keyboard only, when the user asks for more, then the next page loads below the first", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeBlockRules(allBlockRules, { pageSize: 4 });
      await openBlockRulesPage();

      await ruleRows();
      await tabTo(user, screen.getByRole("button", { name: "Show more" }));
      await user.keyboard("{Enter}");

      expect(await screen.findByText("Until Dec 31, 2024")).toBeInTheDocument();
      expect(await ruleRows()).toHaveLength(allBlockRules.length);
    });
  });

  describe("translation", () => {
    const languages = [
      {
        lng: "en",
        title: "Block rules",
        description:
          "Every import drops the data that these rules match. Removing a rule brings no data back.",
        columns: [
          "Level",
          "Target",
          "Period",
          "Origin",
          "Blocked",
          "Created",
          "Actions",
        ],
        rows: [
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
            "Sample: Weight 150.5 kg Nov 3, 2026, 8:00 AM From Withings",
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
        ],
        more: "Show more",
        remove: {
          action: "Remove",
          label: "Remove the rule on Weight from MyFitnessPal",
          title: "Remove the rule on Weight from MyFitnessPal?",
          description:
            "From the next import, Verve stores this data again. Removing the rule brings no data back: the data returns only with an import that holds it, such as a new import of an Apple Health export (XML), since Health Auto Export only resends recent data.",
          cancel: "Cancel",
          confirm: "Remove rule",
          recordLabel: "Remove the rule on Running on Oct 12, 2026, 6:00 PM",
        },
        create: {
          action: "Create a rule",
          title: "Create a block rule",
          description:
            "Every import drops the data that the rule matches, from the next one.",
          source: "Source",
          sources: [
            "Any source",
            "Alex's iPhone",
            "Health",
            "Health Auto Export",
            "My watch",
            "Withings",
          ],
          type: "Type of data",
          types: [
            "Any type of data",
            "Heart rate",
            "HKQuantityTypeIdentifierUVExposure",
            "Sleep",
            "Steps",
            "Weight",
          ],
          firstDay: "First day",
          lastDay: "Last day",
          lastDayBeforeFirst: "The last day cannot be before the first.",
          deleteExisting: "Also delete the existing data",
          chooseScope:
            "Choose a source or a type of data to count its existing data.",
          scopeRequired: "Choose a source, a type of data, or both.",
          preview:
            "Deletes 1,284 samples and 3 workouts recorded between 2019 and 2021. A deletion cannot be undone.",
          noData: "No data matches this rule yet.",
          cancel: "Cancel",
          submit: "Create rule",
          exists: "You already have a rule for this data and this period.",
        },
        empty: {
          title: "No block rules yet",
          description:
            "A block rule keeps data out of Verve: every import drops the data of a source, of a type of data, or of a type from one source, over all time or a period. Deleting data can also create one.",
        },
      },
      {
        lng: "fr",
        title: "Règles de blocage",
        description:
          "Chaque importation écarte les données que ces règles visent. Retirer une règle ne fait revenir aucune donnée.",
        columns: [
          "Niveau",
          "Cible",
          "Période",
          "Origine",
          "Bloquées",
          "Créée le",
          "Actions",
        ],
        rows: [
          [
            "Source et type",
            "Poids Provenant de MyFitnessPal",
            "Du 1 janv. 2019 au 31 déc. 2021",
            "Manuelle",
            "1 284",
            "11 nov. 2026",
          ],
          [
            "Type de données",
            "Fréquence cardiaque",
            "Depuis le 1 janv. 2026",
            "Manuelle",
            "0",
            "5 nov. 2026",
          ],
          [
            "Source",
            "Health Auto Export",
            "Toute la période",
            "Issue d'une suppression",
            "12 345",
            "4 nov. 2026",
          ],
          [
            "Enregistrement",
            "Échantillon : Poids 150,5 kg 3 nov. 2026, 08:00 Provenant de Withings",
            "Toute la période",
            "Issue d'une suppression",
            "2",
            "3 nov. 2026",
          ],
          [
            "Enregistrement",
            "Entraînement : Course à pied Du 12 oct. 2026, 18:00 au 18:45 Provenant de My watch",
            "Toute la période",
            "Issue d'une suppression",
            "0",
            "13 oct. 2026",
          ],
          [
            "Enregistrement",
            "Échantillon : Sommeil Du 1 oct. 2026, 23:30 au 2 oct. 2026, 07:15 Provenant de My watch",
            "Toute la période",
            "Issue d'une suppression",
            "1",
            "2 oct. 2026",
          ],
          [
            "Type de données",
            "HKQuantityTypeIdentifierUVExposure",
            "Jusqu'au 31 déc. 2024",
            "Manuelle",
            "30",
            "1 sept. 2026",
          ],
        ],
        more: "Afficher plus",
        remove: {
          action: "Retirer",
          label: "Retirer la règle sur Poids provenant de MyFitnessPal",
          title: "Retirer la règle sur Poids provenant de MyFitnessPal ?",
          description:
            "Dès la prochaine importation, Verve enregistre de nouveau ces données. Retirer la règle ne fait revenir aucune donnée : les données reviennent seulement avec une importation qui les contient, comme une nouvelle importation d'un export d'Apple Santé (XML), car Health Auto Export ne renvoie que les données récentes.",
          cancel: "Annuler",
          confirm: "Retirer la règle",
          recordLabel:
            "Retirer la règle sur Course à pied du 12 oct. 2026, 18:00",
        },
        create: {
          action: "Créer une règle",
          title: "Créer une règle de blocage",
          description:
            "Chaque importation écarte les données que la règle vise, dès la prochaine.",
          source: "Source",
          sources: [
            "Toutes les sources",
            "Alex's iPhone",
            "Health",
            "Health Auto Export",
            "My watch",
            "Withings",
          ],
          type: "Type de données",
          types: [
            "Tous les types de données",
            "Fréquence cardiaque",
            "HKQuantityTypeIdentifierUVExposure",
            "Pas",
            "Poids",
            "Sommeil",
          ],
          firstDay: "Premier jour",
          lastDay: "Dernier jour",
          lastDayBeforeFirst:
            "Le dernier jour ne peut pas précéder le premier.",
          deleteExisting: "Supprimer aussi les données existantes",
          chooseScope:
            "Choisissez une source ou un type de données pour compter ses données existantes.",
          scopeRequired:
            "Choisissez une source, un type de données, ou les deux.",
          preview:
            // The digits of a number are grouped by a narrow no-break space.
            "Supprime 1\u202f284 échantillons et 3 entraînements enregistrés entre 2019 et 2021. Une suppression est irréversible.",
          noData: "Aucune donnée ne correspond encore à cette règle.",
          cancel: "Annuler",
          submit: "Créer la règle",
          exists: "Vous avez déjà une règle pour ces données et cette période.",
        },
        empty: {
          title: "Aucune règle de blocage pour l'instant",
          description:
            "Une règle de blocage tient des données à l'écart de Verve : chaque importation écarte les données d'une source, d'un type de données ou d'un type provenant d'une source, sur toute la période ou sur une partie. Une suppression de données peut aussi en créer une.",
        },
      },
    ];

    /** Opens the block rules page in `lng`, whose heading is `title`. */
    async function openTranslatedPage(lng: string, title: string) {
      const i18n = await initI18n();
      await i18n.changeLanguage(lng);
      return openBlockRulesPage(title);
    }

    /** The aberrant weigh-in, with a decimal value. */
    const decimalWeighIn: BlockRule = {
      ...aberrantWeighIn,
      record: {
        kind: "sample",
        type: "body_mass",
        start: "2026-11-03T07:00:00Z",
        end: "2026-11-03T07:00:00Z",
        value: 150.5,
      },
    };

    /** The rules of the tests, a decimal value among them. */
    const rules = allBlockRules.map((rule) =>
      rule.id === aberrantWeighIn.id ? decimalWeighIn : rule,
    );

    it.each(languages)(
      "given the app in $lng, then the page, its table, the levels, the targets, the periods, the origins, the numbers, the dates and the more button are translated",
      async ({ lng, title, description, columns, rows, more }) => {
        fakeMetrics();
        fakeBlockRules([...rules, { ...healthAutoExportRule, id: 100 }], {
          pageSize: rules.length,
        });
        await openTranslatedPage(lng, title);

        expect(screen.getByText(description)).toBeInTheDocument();
        const table = await screen.findByRole("table", { name: title });
        expect(
          within(table)
            .getAllByRole("columnheader")
            .map((header) => header.textContent),
        ).toEqual(columns);
        expect((await ruleRows(title)).map(cellTexts)).toEqual(rows);
        expect(screen.getByRole("button", { name: more })).toBeInTheDocument();
      },
    );

    it.each(languages)(
      "given the app in $lng, then the remove action and its confirmation are translated",
      async ({ lng, title, remove }) => {
        const user = userEvent.setup();
        fakeMetrics();
        fakeBlockRules();
        await openTranslatedPage(lng, title);

        expect(
          await screen.findByRole("button", { name: remove.recordLabel }),
        ).toHaveTextContent(remove.action);
        await user.click(screen.getByRole("button", { name: remove.label }));
        const dialog = await screen.findByRole("alertdialog", {
          name: remove.title,
        });

        expect(dialog).toHaveAccessibleDescription(remove.description);
        expect(
          within(dialog).getByRole("button", { name: remove.cancel }),
        ).toBeInTheDocument();
        expect(
          within(dialog).getByRole("button", { name: remove.confirm }),
        ).toBeInTheDocument();
      },
    );

    it.each(languages)(
      "given the app in $lng, then the creation dialog, its fields, its options, the deletion of the existing data, the period error and the error of an existing rule are translated",
      async ({ lng, title, create }) => {
        const user = userEvent.setup();
        fakeMetrics();
        fakeSources();
        fakeBlockRules();
        fakeDeletionPreview({
          samples: 1_284,
          workouts: 3,
          period: {
            start: "2018-12-31T23:30:00Z",
            end: "2021-12-31T22:30:00Z",
          },
        });
        await openTranslatedPage(lng, title);

        await user.click(
          await screen.findByRole("button", { name: create.action }),
        );
        const dialog = await screen.findByRole("dialog", {
          name: create.title,
        });
        expect(dialog).toHaveAccessibleDescription(create.description);
        const source = within(dialog).getByRole("combobox", {
          name: create.source,
        });
        await within(source).findByRole("option", { name: "Withings" });
        expect(optionNames(source)).toEqual(create.sources);
        const type = within(dialog).getByRole("combobox", {
          name: create.type,
        });
        expect(optionNames(type)).toEqual(create.types);
        const firstDay = within(dialog).getByLabelText(create.firstDay);
        const lastDay = within(dialog).getByLabelText(create.lastDay);
        const deleteExisting = within(dialog).getByRole("checkbox", {
          name: new RegExp(`^${create.deleteExisting}`),
        });
        expect(deleteExisting).toHaveAccessibleDescription(create.chooseScope);
        const submit = within(dialog).getByRole("button", {
          name: create.submit,
        });
        expect(submit).toHaveAccessibleDescription(create.scopeRequired);
        expect(
          within(dialog).getByRole("button", { name: create.cancel }),
        ).toBeInTheDocument();

        // The source of a rule that the user has, for all time.
        await user.selectOptions(source, "Health Auto Export");
        await waitFor(() => {
          expect(deleteExisting).toHaveAccessibleDescription(create.preview);
        });
        await user.type(firstDay, "2021-12-31");
        await user.type(lastDay, "2019-01-01");
        expect(lastDay).toHaveAccessibleDescription(create.lastDayBeforeFirst);
        await user.clear(lastDay);
        await user.clear(firstDay);
        await user.click(submit);

        expect(await within(dialog).findByRole("alert")).toHaveTextContent(
          create.exists,
        );
      },
    );

    it.each(languages)(
      "given the app in $lng and no rule, then the explanation and its button are translated",
      async ({ lng, title, create, empty }) => {
        fakeMetrics();
        fakeBlockRules([]);
        await openTranslatedPage(lng, title);

        const region = await screen.findByRole("region", { name: empty.title });
        expect(region).toHaveTextContent(empty.description);
        expect(
          within(region).getByRole("button", { name: create.action }),
        ).toBeInTheDocument();
      },
    );
  });
});
