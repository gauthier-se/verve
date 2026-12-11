import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { delay, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Source } from "@/api/generated";
import { initI18n } from "@/i18n";
import { problemResponse } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { recordRequests } from "@/test/requests";
import { fakeAuth, member, server } from "@/test/server";
import {
  allSources,
  autoExport,
  dataDeletionPath,
  deletionPreviewPath,
  fakeDataDeletions,
  fakeDeletionPreview,
  fakeSourceMerges,
  fakeSources,
  fakeSourceUpdates,
  healthApp,
  myFitnessPal,
  myFitnessPalPreview,
  myWatch,
  oldWatch,
  scale,
  sourcesPath,
} from "@/test/sources";

/** The current time of every test: the fixtures date from before. */
const now = new Date("2026-11-11T12:00:00Z");

/** Opens the sources page for `member`, once it shows its heading. */
async function openSourcesPage(heading = "Sources") {
  server.use(...fakeAuth({ user: member, signedIn: true }));
  const rendered = renderRoute("/settings/sources");
  await screen.findByRole("heading", { level: 1, name: heading });
  return rendered;
}

/** The rows of the table of sources, without its header, once it shows. */
async function sourceRows(name = "Sources") {
  const table = await screen.findByRole("table", { name });
  return within(table).getAllByRole("row").slice(1);
}

/** The row of the source shown as `displayName`. */
async function findSourceRow(displayName: string, name = "Sources") {
  const row = (await sourceRows(name)).find(
    (candidate) => within(candidate).queryByText(displayName) !== null,
  );
  if (row === undefined) {
    throw new Error(`no row for the source ${displayName}`);
  }
  return row;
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
 * cell that selects its source and the cell of its actions menu.
 */
function cellTexts(row: HTMLElement) {
  return within(row)
    .getAllByRole("cell")
    .slice(1)
    .filter((cell) => within(cell).queryByRole("button") === null)
    .map(texts);
}

/**
 * Opens the actions menu of the row of the source shown as `displayName`,
 * named `label`, and returns the menu.
 */
async function openActions(
  user: UserEvent,
  displayName: string,
  label = `Actions for ${displayName}`,
) {
  const row = await findSourceRow(displayName);
  await user.click(within(row).getByRole("button", { name: label }));
  return screen.findByRole("menu", { name: label });
}

/**
 * Chooses the action `name` in the menu of the row of the source shown as
 * `displayName`, and returns the dialog that it opens, named `title`.
 */
async function chooseAction(
  user: UserEvent,
  displayName: string,
  name: string,
  title: string,
) {
  const menu = await openActions(user, displayName);
  await user.click(within(menu).getByRole("menuitem", { name }));
  return screen.findByRole("dialog", { name: title });
}

/** Opens the renaming of the source shown as `displayName`. */
async function openRename(user: UserEvent, displayName: string) {
  const dialog = await chooseAction(
    user,
    displayName,
    "Rename",
    `Rename ${displayName}`,
  );
  return {
    dialog,
    name: within(dialog).getByRole("textbox", { name: "Name" }),
    submit: within(dialog).getByRole("button", { name: "Rename" }),
  };
}

/** Opens the change of the kind of the source shown as `displayName`. */
async function openKindChange(user: UserEvent, displayName: string) {
  const dialog = await chooseAction(
    user,
    displayName,
    "Change kind",
    `Change the kind of ${displayName}`,
  );
  return {
    dialog,
    kind: within(dialog).getByRole("combobox", { name: "Kind" }),
    submit: within(dialog).getByRole("button", { name: "Change kind" }),
  };
}

/** Opens the deletion of the data of the source shown as `displayName`. */
async function openDeletion(user: UserEvent, displayName: string) {
  const dialog = await chooseAction(
    user,
    displayName,
    "Delete data",
    `Delete the data of ${displayName}`,
  );
  return {
    dialog,
    block: within(dialog).getByRole("checkbox", {
      name: /^Block from future imports/,
    }),
    submit: within(dialog).getByRole("button", { name: "Delete data" }),
  };
}

/** Checks the box that selects the source shown as `displayName`. */
async function selectSource(user: UserEvent, displayName: string) {
  const row = await findSourceRow(displayName);
  await user.click(
    within(row).getByRole("checkbox", { name: `Select ${displayName}` }),
  );
}

/** The button that merges the selected sources. */
function mergeButton() {
  return screen.getByRole("button", { name: "Merge sources" });
}

/**
 * Selects the sources shown as `displayNames`, in that order, then opens
 * their merge.
 */
async function openMerge(user: UserEvent, displayNames: string[]) {
  for (const displayName of displayNames) {
    await selectSource(user, displayName);
  }
  await user.click(mergeButton());
  const dialog = await screen.findByRole("dialog", { name: "Merge sources" });
  return {
    dialog,
    targets: within(dialog).getByRole("radiogroup", {
      name: "Source that keeps the data",
    }),
    submit: within(dialog).getByRole("button", { name: "Merge" }),
  };
}

/** The live region of the page whose text is `text`, once it shows. */
async function findStatus(text: string) {
  return waitFor(() => {
    const status = screen
      .getAllByRole("status")
      .find((region) => region.textContent === text);
    expect(status).toBeDefined();
    return status;
  });
}

/** Moves the focus with Tab until it reaches `target`. */
async function tabTo(user: UserEvent, target: HTMLElement) {
  for (let i = 0; i < 30 && document.activeElement !== target; i++) {
    await user.tab();
  }
  expect(target).toHaveFocus();
}

/** Waits until no dialog is open. */
async function dialogsClosed() {
  await waitFor(() => {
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

describe("sources page", () => {
  describe("table", () => {
    it("given sources, then the table lists them by display name, each with its display name, its name and device model when they differ from it, its translated kind, its sample count, and its first and last seen dates in the timezone of the user", async () => {
      fakeSources();
      await openSourcesPage();

      const table = await screen.findByRole("table", { name: "Sources" });
      expect(
        within(table)
          .getAllByRole("columnheader")
          .map((header) => header.textContent),
      ).toEqual([
        "Selection",
        "Source",
        "Kind",
        "Samples",
        "First seen",
        "Last seen",
        "Actions",
      ]);
      expect((await sourceRows()).map(cellTexts)).toEqual([
        [
          "Alex's iPhone Device iPhone",
          "Phone",
          "1,250,000",
          "Jan 1, 2024",
          "Nov 11, 2026",
        ],
        [
          "Health Device iPhone",
          "Manual entry",
          "42",
          "Jun 1, 2025",
          "Oct 20, 2026",
        ],
        [
          "Health Auto Export",
          "Aggregated",
          "0",
          "Nov 3, 2026",
          "Nov 11, 2026",
        ],
        [
          "My watch Received as Alex's Apple Watch, device Watch",
          "Watch",
          "4,812,345",
          "Mar 2, 2024",
          "Nov 11, 2026",
        ],
        ["Withings New", "Scale", "12", "Nov 8, 2026", "Nov 11, 2026"],
      ]);
    });

    it.each([
      { kind: "watch", label: "Watch" },
      { kind: "phone", label: "Phone" },
      { kind: "scale", label: "Scale" },
      { kind: "ring", label: "Ring" },
      { kind: "app", label: "App" },
      { kind: "manual", label: "Manual entry" },
      { kind: "aggregated", label: "Aggregated" },
      { kind: "unknown", label: "Unknown" },
    ] as const)(
      "given a source of kind $kind, then its row shows the kind as $label",
      async ({ kind, label }) => {
        fakeSources([{ ...scale, kind }]);
        await openSourcesPage();

        expect(cellTexts(await findSourceRow("Withings"))[1]).toBe(label);
      },
    );

    it("given the sources cannot be loaded, then the page says so", async () => {
      server.use(
        http.get(sourcesPath, () =>
          problemResponse({
            title: "Internal Server Error",
            status: 500,
            code: "internal",
          }),
        ),
      );
      await openSourcesPage();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Something went wrong. Try again.",
      );
    });
  });

  describe("new sources", () => {
    it.each([
      { age: "3 days", firstSeenAt: "2026-11-08T12:00:00Z", marked: true },
      {
        age: "6 days and 23 hours",
        firstSeenAt: "2026-11-04T13:00:00Z",
        marked: true,
      },
      {
        age: "7 days and 1 hour",
        firstSeenAt: "2026-11-04T11:00:00Z",
        marked: false,
      },
      { age: "2 years", firstSeenAt: "2024-11-11T12:00:00Z", marked: false },
    ])(
      "given a source first seen $age ago, then its row is marked New in text: $marked",
      async ({ firstSeenAt, marked }) => {
        fakeSources([{ ...scale, firstSeenAt }]);
        await openSourcesPage();

        const row = await findSourceRow("Withings");
        expect(within(row).queryByText("New") !== null).toBe(marked);
      },
    );
  });

  describe("empty state", () => {
    it("given a user without sources, then the page says that sources appear with the first import, and links to the imports page", async () => {
      const user = userEvent.setup();
      fakeSources([]);
      const { router } = await openSourcesPage();

      const empty = await screen.findByRole("region", {
        name: "No sources yet",
      });
      expect(empty).toHaveTextContent(
        "Sources appear with your first import: each app and device that recorded your data becomes a source.",
      );
      expect(screen.queryByRole("table")).not.toBeInTheDocument();

      await user.click(
        within(empty).getByRole("link", { name: "Go to imports" }),
      );

      expect(
        await screen.findByRole("heading", { level: 1, name: "Imports" }),
      ).toBeInTheDocument();
      expect(router.state.location.pathname).toBe("/imports");
    });
  });
  describe("actions", () => {
    it("given a source, then its actions menu offers to rename it, to change its kind and to delete its data", async () => {
      const user = userEvent.setup();
      fakeSources();
      await openSourcesPage();

      const menu = await openActions(user, "My watch");

      expect(
        within(menu)
          .getAllByRole("menuitem")
          .map((item) => item.textContent),
      ).toEqual(["Rename", "Change kind", "Delete data"]);
    });
  });

  describe("renaming", () => {
    it("given a source, when the user renames it, then the app sends the display name, and the row shows the new name in its place by display name", async () => {
      const user = userEvent.setup();
      fakeSources();
      const { updates } = fakeSourceUpdates();
      await openSourcesPage();

      const { name, submit } = await openRename(user, "My watch");
      expect(name).toHaveValue("My watch");
      await user.clear(name);
      await user.type(name, "Apple Watch");
      await user.click(submit);

      await dialogsClosed();
      expect(updates).toEqual([
        { id: myWatch.id, body: { displayName: "Apple Watch" } },
      ]);
      expect((await sourceRows()).map((row) => cellTexts(row)[0])).toEqual([
        "Alex's iPhone Device iPhone",
        "Apple Watch Received as Alex's Apple Watch, device Watch",
        "Health Device iPhone",
        "Health Auto Export",
        "Withings New",
      ]);
    });

    it("given a name with spaces around it, when the user renames a source, then the app sends it without them", async () => {
      const user = userEvent.setup();
      fakeSources();
      const { updates } = fakeSourceUpdates();
      await openSourcesPage();

      const { name, submit } = await openRename(user, "Withings");
      await user.clear(name);
      await user.type(name, "  Bathroom scale  ");
      await user.click(submit);

      await dialogsClosed();
      expect(updates).toEqual([
        { id: scale.id, body: { displayName: "Bathroom scale" } },
      ]);
      expect(await findSourceRow("Bathroom scale")).toBeInTheDocument();
    });

    it("given a name of 64 characters, some outside the Basic Multilingual Plane, when the user renames a source, then the app sends it", async () => {
      const user = userEvent.setup();
      fakeSources();
      const { updates } = fakeSourceUpdates();
      await openSourcesPage();
      const longest = "🏃".repeat(64);

      const { name, submit } = await openRename(user, "Withings");
      await user.clear(name);
      await user.type(name, longest);
      await user.click(submit);

      await dialogsClosed();
      expect(updates).toEqual([
        { id: scale.id, body: { displayName: longest } },
      ]);
    });

    it.each([
      { case: "an empty name", typed: "", message: "Enter a name." },
      { case: "only spaces", typed: "   ", message: "Enter a name." },
      {
        case: "a name of 65 characters",
        typed: "a".repeat(65),
        message: "Use at most 64 characters for the name.",
      },
    ])(
      "given $case, when the user renames a source, then the name says why and nothing is sent",
      async ({ typed, message }) => {
        const user = userEvent.setup();
        fakeSources();
        const { updates } = fakeSourceUpdates();
        await openSourcesPage();

        const { dialog, name, submit } = await openRename(user, "My watch");
        await user.clear(name);
        if (typed !== "") {
          await user.type(name, typed);
        }
        await user.click(submit);

        expect(name).toHaveAttribute("aria-invalid", "true");
        expect(name).toHaveAccessibleDescription(message);
        expect(dialog).toBeInTheDocument();
        expect(updates).toEqual([]);
      },
    );

    it("given the renaming, when the user cancels, then nothing is sent and the row keeps its name", async () => {
      const user = userEvent.setup();
      fakeSources();
      const { updates } = fakeSourceUpdates();
      await openSourcesPage();

      const { dialog, name } = await openRename(user, "My watch");
      await user.type(name, " 2");
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

      await dialogsClosed();
      expect(updates).toEqual([]);
      expect(await findSourceRow("My watch")).toBeInTheDocument();
    });
  });

  describe("kind", () => {
    it("given a source, when the user opens the change of its kind, then the dialog says that the types of the source are recomputed and offers the eight kinds, its own selected", async () => {
      const user = userEvent.setup();
      fakeSources();
      await openSourcesPage();

      const { dialog, kind } = await openKindChange(user, "Health");

      expect(dialog).toHaveAccessibleDescription(
        "The kind places the source in the default source priorities. Once you change it, Verve recomputes every type of data that the source recorded.",
      );
      expect(
        within(kind)
          .getAllByRole("option")
          .map((option) => option.textContent),
      ).toEqual([
        "Watch",
        "Phone",
        "Scale",
        "Ring",
        "App",
        "Manual entry",
        "Aggregated",
        "Unknown",
      ]);
      expect(kind).toHaveDisplayValue("Manual entry");
    });

    it("given a source, when the user changes its kind, then the app sends the kind and the row shows it", async () => {
      const user = userEvent.setup();
      fakeSources();
      const { updates } = fakeSourceUpdates();
      await openSourcesPage();

      const { kind, submit } = await openKindChange(user, "Health");
      await user.selectOptions(kind, "App");
      await user.click(submit);

      await dialogsClosed();
      expect(updates).toEqual([{ id: healthApp.id, body: { kind: "app" } }]);
      expect(cellTexts(await findSourceRow("Health"))[1]).toBe("App");
    });

    it("given the change of a kind, while the selected kind is the kind of the source, then it cannot be sent, so that a detected kind is not set by the user unchanged", async () => {
      const user = userEvent.setup();
      fakeSources();
      const { updates } = fakeSourceUpdates();
      await openSourcesPage();

      const { kind, submit } = await openKindChange(user, "My watch");
      expect(submit).toBeDisabled();
      await user.selectOptions(kind, "Phone");
      expect(submit).toBeEnabled();
      await user.selectOptions(kind, "Watch");
      expect(submit).toBeDisabled();
      await user.click(submit);

      expect(updates).toEqual([]);
    });

    it("given the change of a kind, when the user cancels, then nothing is sent and the row keeps its kind", async () => {
      const user = userEvent.setup();
      fakeSources();
      const { updates } = fakeSourceUpdates();
      await openSourcesPage();

      const { dialog, kind } = await openKindChange(user, "Health Auto Export");
      await user.selectOptions(kind, "Watch");
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

      await dialogsClosed();
      expect(updates).toEqual([]);
      expect(cellTexts(await findSourceRow("Health Auto Export"))[1]).toBe(
        "Aggregated",
      );
    });
  });

  describe("merging", () => {
    it("given the sources page, when the user selects two sources and chooses to merge them, then a dialog asks the target among them, names the target and the source merged into it, and on confirmation sends POST /api/v1/sources/merge", async () => {
      const user = userEvent.setup();
      const listed = fakeSources([...allSources, oldWatch]);
      const { merges } = fakeSourceMerges(listed);
      await openSourcesPage();

      expect(
        await screen.findByRole("button", { name: "Merge sources" }),
      ).toHaveAccessibleDescription(
        "Select two sources or more that are the same device, such as a watch under an old and a new name, to merge them.",
      );
      expect(mergeButton()).toBeDisabled();
      await selectSource(user, "My watch");
      expect(mergeButton()).toBeDisabled();
      const { dialog, targets, submit } = await openMerge(user, [
        "Alex's old watch",
      ]);

      expect(dialog).toHaveAccessibleDescription(
        "Choose the source that keeps the data. Verve moves the data of the other sources into it in the background, and their future data lands in it too.",
      );
      const radios = within(targets).getAllByRole("radio");
      expect(radios).toHaveLength(2);
      expect(radios[0]).toHaveAccessibleName(/^Alex's old watch/);
      expect(radios[0]).toHaveAccessibleDescription("Watch, 2,104,211 samples");
      expect(radios[1]).toHaveAccessibleName(/^My watch/);
      expect(radios[1]).toHaveAccessibleDescription("Watch, 4,812,345 samples");
      expect(radios[0]).not.toBeChecked();
      expect(radios[1]).not.toBeChecked();
      expect(submit).toBeDisabled();

      await user.click(
        within(targets).getByRole("radio", { name: /^My watch/ }),
      );
      expect(dialog).toHaveTextContent(
        "Alex's old watch will be merged into My watch, which keeps its name and kind.",
      );
      await user.click(submit);

      await dialogsClosed();
      expect(merges).toEqual([
        { targetId: myWatch.id, sourceIds: [oldWatch.id] },
      ]);
      await findStatus(
        "The merge runs in the background. The merged sources show Merge in progress until it ends.",
      );
      expect(
        within(await findSourceRow("My watch")).getByRole("checkbox", {
          name: "Select My watch",
        }),
      ).not.toBeChecked();
      expect(mergeButton()).toBeDisabled();
    });

    it("given three sources selected, when the user picks the target, then the dialog names the target and the two sources merged into it, and the merge sends them in the order of the table", async () => {
      const user = userEvent.setup();
      const listed = fakeSources([...allSources, oldWatch]);
      const { merges } = fakeSourceMerges(listed);
      await openSourcesPage();

      const { dialog, targets, submit } = await openMerge(user, [
        "Withings",
        "My watch",
        "Alex's old watch",
      ]);
      expect(within(targets).getAllByRole("radio")).toHaveLength(3);
      await user.click(
        within(targets).getByRole("radio", { name: /^Withings/ }),
      );
      expect(dialog).toHaveTextContent(
        "Alex's old watch and My watch will be merged into Withings, which keeps its name and kind.",
      );
      await user.click(
        within(targets).getByRole("radio", { name: /^My watch/ }),
      );
      expect(dialog).toHaveTextContent(
        "Alex's old watch and Withings will be merged into My watch, which keeps its name and kind.",
      );
      await user.click(submit);

      await dialogsClosed();
      expect(merges).toEqual([
        { targetId: myWatch.id, sourceIds: [oldWatch.id, scale.id] },
      ]);
    });

    it("given the merge dialog, when the user cancels, then nothing is sent and the sources stay selected", async () => {
      const user = userEvent.setup();
      const listed = fakeSources([...allSources, oldWatch]);
      const { merges } = fakeSourceMerges(listed);
      await openSourcesPage();

      const { dialog, targets } = await openMerge(user, [
        "My watch",
        "Alex's old watch",
      ]);
      await user.click(
        within(targets).getByRole("radio", { name: /^My watch/ }),
      );
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

      await dialogsClosed();
      expect(merges).toEqual([]);
      expect(
        within(await findSourceRow("Alex's old watch")).getByRole("checkbox", {
          name: "Select Alex's old watch",
        }),
      ).toBeChecked();
      expect(mergeButton()).toBeEnabled();
    });

    it("given a merge sent, then the page fetches the sources again, and each source merged shows Merge in progress", async () => {
      const user = userEvent.setup();
      const listed = fakeSources([...allSources, oldWatch]);
      fakeSourceMerges(listed);
      await openSourcesPage();

      const { targets, submit } = await openMerge(user, [
        "My watch",
        "Alex's old watch",
        "Withings",
      ]);
      await user.click(
        within(targets).getByRole("radio", { name: /^My watch/ }),
      );
      await user.click(submit);

      await dialogsClosed();
      await waitFor(async () => {
        expect(cellTexts(await findSourceRow("Alex's old watch")).at(-1)).toBe(
          "Merge in progress",
        );
      });
      expect(cellTexts(await findSourceRow("Withings")).at(-1)).toBe(
        "Merge in progress",
      );
      expect(
        within(await findSourceRow("My watch")).getByRole("button", {
          name: "Actions for My watch",
        }),
      ).toBeInTheDocument();
    });

    it("given a source whose mergedInto is set, then its row shows Merge in progress without actions and cannot be selected", async () => {
      fakeSources([...allSources, { ...oldWatch, mergedInto: myWatch.id }]);
      await openSourcesPage();

      const row = await findSourceRow("Alex's old watch");
      expect(cellTexts(row)).toEqual([
        "Alex's old watch Device Watch",
        "Watch",
        "2,104,211",
        "Sep 20, 2022",
        "Mar 1, 2024",
        "Merge in progress",
      ]);
      expect(within(row).queryByRole("button")).not.toBeInTheDocument();
      expect(within(row).queryByRole("checkbox")).not.toBeInTheDocument();
    });

    it("given a merge in progress, then the page fetches the sources again every 5 seconds while one is, then stops", async () => {
      // The page polls with timers that advance on their own with real time.
      vi.useRealTimers();
      vi.useFakeTimers({
        toFake: [
          "setTimeout",
          "clearTimeout",
          "setInterval",
          "clearInterval",
          "Date",
        ],
        shouldAdvanceTime: true,
      });
      vi.setSystemTime(now);
      const listed = fakeSources([
        ...allSources,
        { ...oldWatch, mergedInto: myWatch.id },
      ]);
      const requests = recordRequests();
      const fetches = () => requests.filter((path) => path === sourcesPath);
      await openSourcesPage();
      await findSourceRow("Alex's old watch");
      expect(fetches()).toHaveLength(1);

      await act(() => vi.advanceTimersByTimeAsync(5_000));
      await waitFor(() => {
        expect(fetches()).toHaveLength(2);
      });

      // The merge ends: the merged source is gone.
      listed.replace(allSources);
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      await waitFor(() => {
        expect(fetches()).toHaveLength(3);
      });
      await waitFor(() => {
        expect(screen.queryByText("Alex's old watch")).not.toBeInTheDocument();
      });

      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(fetches()).toHaveLength(3);
    });

    it("given no merge in progress, then the page does not fetch the sources again", async () => {
      vi.useRealTimers();
      vi.useFakeTimers({
        toFake: [
          "setTimeout",
          "clearTimeout",
          "setInterval",
          "clearInterval",
          "Date",
        ],
        shouldAdvanceTime: true,
      });
      vi.setSystemTime(now);
      fakeSources([...allSources, oldWatch]);
      const requests = recordRequests();
      await openSourcesPage();
      await findSourceRow("Alex's old watch");

      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(requests.filter((path) => path === sourcesPath)).toHaveLength(1);
    });

    it.each([
      {
        status: 422,
        code: "target_among_merged",
        message:
          "The source that keeps the data cannot be one of the sources merged into it. Reload the page and try again.",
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
      "given the merge answers $status $code, then the dialog stays open with the translated message",
      async ({ status, code, message }) => {
        const user = userEvent.setup();
        fakeSources([...allSources, oldWatch]);
        server.use(
          http.post(`${sourcesPath}/merge`, () =>
            problemResponse({ title: "Error", status, code }),
          ),
        );
        await openSourcesPage();

        const { dialog, targets, submit } = await openMerge(user, [
          "My watch",
          "Alex's old watch",
        ]);
        await user.click(
          within(targets).getByRole("radio", { name: /^My watch/ }),
        );
        await user.click(submit);

        expect(await within(dialog).findByRole("alert")).toHaveTextContent(
          message,
        );
        expect(dialog).toBeInTheDocument();
        expect(submit).toBeEnabled();
      },
    );
  });

  describe("deleting data", () => {
    it("given a source, when the user chooses Delete data, then the app previews the deletion of that source alone, and the dialog states its counts and its period in the timezone of the user, with Block from future imports checked", async () => {
      const user = userEvent.setup();
      fakeSources([...allSources, myFitnessPal]);
      const { previews } = fakeDeletionPreview(myFitnessPalPreview);
      await openSourcesPage();

      const { dialog, block, submit } = await openDeletion(
        user,
        "MyFitnessPal",
      );

      expect(
        await within(dialog).findByText(
          "Delete 1,284 samples and 3 workouts from MyFitnessPal between 2019 and 2021.",
        ),
      ).toBeInTheDocument();
      expect(previews).toEqual([{ sourceId: myFitnessPal.id }]);
      expect(dialog).toHaveTextContent(
        "Verve removes the data in the background. A deletion cannot be undone.",
      );
      expect(block).toBeChecked();
      expect(block).toHaveAccessibleDescription(
        "Verve keeps the data of this source out of every future import, its new data included. You can remove the rule on the block rules page.",
      );
      expect(submit).toBeEnabled();
    });

    it.each([
      {
        case: "samples in one year",
        preview: {
          samples: 12,
          workouts: 0,
          period: {
            start: "2026-11-08T09:00:00Z",
            end: "2026-11-11T06:30:00Z",
          },
        },
        text: "Delete 12 samples from Withings in 2026.",
      },
      {
        case: "one sample and one workout",
        preview: {
          samples: 1,
          workouts: 1,
          period: {
            start: "2026-11-08T09:00:00Z",
            end: "2026-11-08T10:00:00Z",
          },
        },
        text: "Delete 1 sample and 1 workout from Withings in 2026.",
      },
      {
        case: "workouts only, over two years",
        preview: {
          samples: 0,
          workouts: 2,
          period: {
            start: "2024-06-01T09:00:00Z",
            end: "2025-06-01T10:00:00Z",
          },
        },
        text: "Delete 2 workouts from Withings between 2024 and 2025.",
      },
      {
        case: "a period that ends in the first hour of a year in the timezone of the user",
        preview: {
          samples: 2,
          workouts: 0,
          period: {
            start: "2025-12-31T10:00:00Z",
            end: "2025-12-31T23:30:00Z",
          },
        },
        text: "Delete 2 samples from Withings between 2025 and 2026.",
      },
    ])(
      "given a preview of $case, then the dialog states it",
      async ({ preview, text }) => {
        const user = userEvent.setup();
        fakeSources();
        fakeDeletionPreview(preview);
        await openSourcesPage();

        const { dialog } = await openDeletion(user, "Withings");

        expect(await within(dialog).findByText(text)).toBeInTheDocument();
      },
    );

    it("given the preview still loading, then the dialog says that it counts the data, and the deletion cannot be sent", async () => {
      const user = userEvent.setup();
      fakeSources();
      server.use(
        http.post(deletionPreviewPath, async () => {
          await delay("infinite");
        }),
      );
      await openSourcesPage();

      const { dialog, submit } = await openDeletion(user, "Withings");

      expect(dialog).toHaveTextContent("Counting the data of Withings…");
      expect(submit).toBeDisabled();
    });

    it("given a preview without any record, then the dialog says that the source has no data, and confirming only sends the deletion, which creates the block rule, while Block from future imports is checked", async () => {
      const user = userEvent.setup();
      const listed = fakeSources();
      fakeDeletionPreview({ samples: 0, workouts: 0 });
      const { deletions } = fakeDataDeletions(listed);
      await openSourcesPage();

      const { dialog, block, submit } = await openDeletion(
        user,
        "Health Auto Export",
      );

      expect(
        await within(dialog).findByText("Health Auto Export has no data."),
      ).toBeInTheDocument();
      expect(dialog).not.toHaveTextContent("A deletion cannot be undone.");
      expect(block).toBeChecked();
      expect(submit).toBeEnabled();
      await user.click(block);
      expect(submit).toBeDisabled();
      await user.click(submit);
      expect(deletions).toEqual([]);

      await user.click(block);
      await user.click(submit);

      await dialogsClosed();
      expect(deletions).toEqual([{ sourceId: autoExport.id, block: true }]);
    });

    it.each([
      { block: true, action: "leaves it checked" },
      { block: false, action: "unchecks it" },
    ])(
      "given the deletion dialog, when the user $action and confirms, then the app sends the scope with block $block, says that the deletion runs in the background, and fetches the sources again",
      async ({ block }) => {
        const user = userEvent.setup();
        const listed = fakeSources([...allSources, myFitnessPal]);
        fakeDeletionPreview(myFitnessPalPreview);
        const { deletions } = fakeDataDeletions(listed, {
          samples: 1_284,
          workouts: 3,
        });
        await openSourcesPage();

        const dialog = await openDeletion(user, "MyFitnessPal");
        await within(dialog.dialog).findByText(/^Delete 1,284 samples/);
        if (!block) {
          await user.click(dialog.block);
        }
        await user.click(dialog.submit);

        await dialogsClosed();
        expect(deletions).toEqual([{ sourceId: myFitnessPal.id, block }]);
        await findStatus(
          "The deletion runs in the background: the sample counts fall as Verve removes the data.",
        );
        await waitFor(async () => {
          expect(cellTexts(await findSourceRow("MyFitnessPal"))[2]).toBe("0");
        });
      },
    );

    it("given the deletion dialog, when the user cancels, then nothing is deleted", async () => {
      const user = userEvent.setup();
      const listed = fakeSources([...allSources, myFitnessPal]);
      fakeDeletionPreview(myFitnessPalPreview);
      const { deletions } = fakeDataDeletions(listed);
      await openSourcesPage();

      const { dialog } = await openDeletion(user, "MyFitnessPal");
      await within(dialog).findByText(/^Delete 1,284 samples/);
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

      await dialogsClosed();
      expect(deletions).toEqual([]);
      expect(cellTexts(await findSourceRow("MyFitnessPal"))[2]).toBe("1,284");
    });

    it.each([
      {
        status: 409,
        code: "merge_in_progress",
        message:
          "A merge of sources is in progress. Wait until it ends, then try again.",
      },
      {
        status: 404,
        code: "not_found",
        message: "This item no longer exists. Reload the page.",
      },
      {
        status: 422,
        code: "validation_failed",
        message:
          "Verve could not accept this request. Reload the page and try again.",
      },
      {
        status: 500,
        code: "internal",
        message: "Something went wrong. Try again.",
      },
    ])(
      "given the deletion answers $status $code, then the dialog stays open with the translated message",
      async ({ status, code, message }) => {
        const user = userEvent.setup();
        fakeSources([...allSources, myFitnessPal]);
        fakeDeletionPreview(myFitnessPalPreview);
        server.use(
          http.post(dataDeletionPath, () =>
            problemResponse({ title: "Error", status, code }),
          ),
        );
        await openSourcesPage();

        const { dialog, submit } = await openDeletion(user, "MyFitnessPal");
        await within(dialog).findByText(/^Delete 1,284 samples/);
        await user.click(submit);

        expect(await within(dialog).findByRole("alert")).toHaveTextContent(
          message,
        );
        expect(dialog).toBeInTheDocument();
        expect(submit).toBeEnabled();
      },
    );

    it.each([
      {
        status: 409,
        code: "merge_in_progress",
        message:
          "A merge of sources is in progress. Wait until it ends, then try again.",
      },
      {
        status: 404,
        code: "not_found",
        message: "This item no longer exists. Reload the page.",
      },
    ])(
      "given the preview answers $status $code, then the dialog says so, and the deletion cannot be sent",
      async ({ status, code, message }) => {
        const user = userEvent.setup();
        fakeSources();
        server.use(
          http.post(deletionPreviewPath, () =>
            problemResponse({ title: "Error", status, code }),
          ),
        );
        await openSourcesPage();

        const { dialog, submit } = await openDeletion(user, "Withings");

        expect(await within(dialog).findByRole("alert")).toHaveTextContent(
          message,
        );
        expect(submit).toBeDisabled();
      },
    );
  });

  describe("errors", () => {
    /** How the user sends each change, from the dialog that it opens. */
    const flows = {
      renaming: async (user: UserEvent) => {
        const { dialog, name, submit } = await openRename(
          user,
          autoExport.displayName,
        );
        await user.type(name, " app");
        await user.click(submit);
        return dialog;
      },
      kind: async (user: UserEvent) => {
        const { dialog, kind, submit } = await openKindChange(
          user,
          autoExport.displayName,
        );
        await user.selectOptions(kind, "App");
        await user.click(submit);
        return dialog;
      },
    };

    it.each([
      {
        flow: "renaming" as const,
        status: 404,
        code: "not_found",
        message: "This item no longer exists. Reload the page.",
      },
      {
        flow: "renaming" as const,
        status: 500,
        code: "internal",
        message: "Something went wrong. Try again.",
      },
      {
        flow: "kind" as const,
        status: 404,
        code: "not_found",
        message: "This item no longer exists. Reload the page.",
      },
      {
        flow: "kind" as const,
        status: 500,
        code: "internal",
        message: "Something went wrong. Try again.",
      },
    ])(
      "given the $flow answers $status $code, then the dialog stays open with the translated message, and the row is unchanged once it closes",
      async ({ flow, status, code, message }) => {
        const user = userEvent.setup();
        fakeSources();
        server.use(
          http.patch(`${sourcesPath}/:id`, () =>
            problemResponse({ title: "Error", status, code }),
          ),
        );
        await openSourcesPage();

        const dialog = await flows[flow](user);

        expect(await within(dialog).findByRole("alert")).toHaveTextContent(
          message,
        );
        expect(dialog).toBeInTheDocument();
        await user.click(
          within(dialog).getByRole("button", { name: "Cancel" }),
        );
        await dialogsClosed();
        expect(cellTexts(await findSourceRow("Health Auto Export"))).toEqual([
          "Health Auto Export",
          "Aggregated",
          "0",
          "Nov 3, 2026",
          "Nov 11, 2026",
        ]);
      },
    );

    it("given a failed change, when the user sends it again and it succeeds, then the dialog closes and the row shows the change", async () => {
      const user = userEvent.setup();
      fakeSources();
      const { updates } = fakeSourceUpdates();
      server.use(
        http.patch(
          `${sourcesPath}/:id`,
          () =>
            problemResponse({
              title: "Internal Server Error",
              status: 500,
              code: "internal",
            }),
          { once: true },
        ),
      );
      await openSourcesPage();

      const dialog = await flows.kind(user);
      await within(dialog).findByRole("alert");
      await user.click(
        within(dialog).getByRole("button", { name: "Change kind" }),
      );

      await dialogsClosed();
      expect(updates).toEqual([{ id: autoExport.id, body: { kind: "app" } }]);
      expect(cellTexts(await findSourceRow("Health Auto Export"))[1]).toBe(
        "App",
      );
    });
  });
  describe("keyboard", () => {
    /** Opens the menu of the row of My watch with the keyboard. */
    async function openMenuWithKeyboard(user: UserEvent) {
      const actions = within(await findSourceRow("My watch")).getByRole(
        "button",
        { name: "Actions for My watch" },
      );
      await tabTo(user, actions);
      await user.keyboard("{Enter}");
      const menu = await screen.findByRole("menu", {
        name: "Actions for My watch",
      });
      await waitFor(() => {
        expect(
          within(menu).getByRole("menuitem", { name: "Rename" }),
        ).toHaveFocus();
      });
      return { actions, menu };
    }

    it("given the keyboard only, when the user opens the menu of a row, renames the source and presses Enter, then the renaming is sent and the focus returns to the actions button", async () => {
      const user = userEvent.setup();
      fakeSources();
      const { updates } = fakeSourceUpdates();
      await openSourcesPage();

      const { actions } = await openMenuWithKeyboard(user);
      await user.keyboard("{Enter}");
      const dialog = await screen.findByRole("dialog", {
        name: "Rename My watch",
      });
      const name = within(dialog).getByRole("textbox", { name: "Name" });
      await tabTo(user, name);
      await user.clear(name);
      await user.keyboard("Running watch{Enter}");

      await dialogsClosed();
      expect(updates).toEqual([
        { id: myWatch.id, body: { displayName: "Running watch" } },
      ]);
      expect(await findSourceRow("Running watch")).toBeInTheDocument();
      await waitFor(() => {
        expect(actions).toHaveFocus();
      });
      expect(actions).toHaveAccessibleName("Actions for Running watch");
    });

    it("given the keyboard only, when the user chooses the change of a kind, selects a kind and confirms it, then the change is sent and the focus returns to the actions button", async () => {
      const user = userEvent.setup();
      fakeSources();
      const { updates } = fakeSourceUpdates();
      await openSourcesPage();

      const { actions, menu } = await openMenuWithKeyboard(user);
      await user.keyboard("{ArrowDown}");
      expect(
        within(menu).getByRole("menuitem", { name: "Change kind" }),
      ).toHaveFocus();
      await user.keyboard("{Enter}");
      const dialog = await screen.findByRole("dialog", {
        name: "Change the kind of My watch",
      });
      const kind = within(dialog).getByRole("combobox", { name: "Kind" });
      await tabTo(user, kind);
      await user.selectOptions(kind, "Ring");
      await tabTo(
        user,
        within(dialog).getByRole("button", { name: "Change kind" }),
      );
      await user.keyboard("{Enter}");

      await dialogsClosed();
      expect(updates).toEqual([{ id: myWatch.id, body: { kind: "ring" } }]);
      expect(cellTexts(await findSourceRow("My watch"))[1]).toBe("Ring");
      await waitFor(() => {
        expect(actions).toHaveFocus();
      });
    });

    it.each(["Rename", "Change kind"])(
      "given the dialog of %s, when the user presses Escape, then it closes without sending anything and the focus returns to the actions button",
      async (action) => {
        const user = userEvent.setup();
        fakeSources();
        const { updates } = fakeSourceUpdates();
        await openSourcesPage();

        const { actions, menu } = await openMenuWithKeyboard(user);
        if (action === "Change kind") {
          await user.keyboard("{ArrowDown}");
        }
        expect(
          within(menu).getByRole("menuitem", { name: action }),
        ).toHaveFocus();
        await user.keyboard("{Enter}");
        await screen.findByRole("dialog");
        await user.keyboard("{Escape}");

        await dialogsClosed();
        expect(updates).toEqual([]);
        await waitFor(() => {
          expect(actions).toHaveFocus();
        });
      },
    );
  });

  describe("translation", () => {
    const languages = [
      {
        lng: "en",
        title: "Sources",
        description:
          "Each app and device that recorded your data is a source. Its kind places it in the default source priorities.",
        columns: [
          "Selection",
          "Source",
          "Kind",
          "Samples",
          "First seen",
          "Last seen",
          "Actions",
        ],
        rows: [
          [
            "Alex's iPhone Device iPhone",
            "Phone",
            "1,250,000",
            "Jan 1, 2024",
            "Nov 11, 2026",
          ],
          [
            "Bathroom scale Received as Withings Body+",
            "Scale",
            "730",
            "Jan 15, 2025",
            "Nov 9, 2026",
          ],
          [
            "Health Device iPhone",
            "Manual entry",
            "42",
            "Jun 1, 2025",
            "Oct 20, 2026",
          ],
          [
            "Health Auto Export",
            "Aggregated",
            "0",
            "Nov 3, 2026",
            "Nov 11, 2026",
          ],
          [
            "My watch Received as Alex's Apple Watch, device Watch",
            "Watch",
            "4,812,345",
            "Mar 2, 2024",
            "Nov 11, 2026",
          ],
          ["Withings New", "Scale", "12", "Nov 8, 2026", "Nov 11, 2026"],
        ],
        actions: "Actions for My watch",
        menu: {
          rename: "Rename",
          kind: "Change kind",
          delete: "Delete data",
        },
        rename: {
          title: "Rename My watch",
          description:
            "The name shown for this source in Verve. The name received with its data does not change.",
          name: "Name",
          cancel: "Cancel",
          submit: "Rename",
          required: "Enter a name.",
          tooLong: "Use at most 64 characters for the name.",
        },
        kind: {
          title: "Change the kind of My watch",
          description:
            "The kind places the source in the default source priorities. Once you change it, Verve recomputes every type of data that the source recorded.",
          label: "Kind",
          options: [
            "Watch",
            "Phone",
            "Scale",
            "Ring",
            "App",
            "Manual entry",
            "Aggregated",
            "Unknown",
          ],
          cancel: "Cancel",
          submit: "Change kind",
        },
        notFound: "This item no longer exists. Reload the page.",
        empty: {
          title: "No sources yet",
          description:
            "Sources appear with your first import: each app and device that recorded your data becomes a source.",
          link: "Go to imports",
        },
      },
      {
        lng: "fr",
        title: "Sources",
        description:
          "Chaque application et chaque appareil qui a enregistré vos données est une source. Son type la place dans les priorités de sources par défaut.",
        columns: [
          "Sélection",
          "Source",
          "Type",
          "Échantillons",
          "Première apparition",
          "Dernière apparition",
          "Actions",
        ],
        rows: [
          [
            "Alex's iPhone Appareil iPhone",
            "Téléphone",
            "1 250 000",
            "1 janv. 2024",
            "11 nov. 2026",
          ],
          [
            "Bathroom scale Reçue sous le nom Withings Body+",
            "Balance",
            "730",
            "15 janv. 2025",
            "9 nov. 2026",
          ],
          [
            "Health Appareil iPhone",
            "Saisie manuelle",
            "42",
            "1 juin 2025",
            "20 oct. 2026",
          ],
          [
            "Health Auto Export",
            "Données agrégées",
            "0",
            "3 nov. 2026",
            "11 nov. 2026",
          ],
          [
            "My watch Reçue sous le nom Alex's Apple Watch, appareil Watch",
            "Montre",
            "4 812 345",
            "2 mars 2024",
            "11 nov. 2026",
          ],
          ["Withings Nouvelle", "Balance", "12", "8 nov. 2026", "11 nov. 2026"],
        ],
        actions: "Actions pour My watch",
        menu: {
          rename: "Renommer",
          kind: "Changer le type",
          delete: "Supprimer les données",
        },
        rename: {
          title: "Renommer My watch",
          description:
            "Le nom affiché pour cette source dans Verve. Le nom reçu avec ses données ne change pas.",
          name: "Nom",
          cancel: "Annuler",
          submit: "Renommer",
          required: "Saisissez un nom.",
          tooLong: "Utilisez au plus 64 caractères pour le nom.",
        },
        kind: {
          title: "Changer le type de My watch",
          description:
            "Le type place la source dans les priorités de sources par défaut. Une fois que vous le changez, Verve recalcule toutes les catégories de données que la source a enregistrées.",
          label: "Type",
          options: [
            "Montre",
            "Téléphone",
            "Balance",
            "Bague",
            "Application",
            "Saisie manuelle",
            "Données agrégées",
            "Inconnu",
          ],
          cancel: "Annuler",
          submit: "Changer le type",
        },
        notFound: "Cet élément n'existe plus. Rechargez la page.",
        empty: {
          title: "Aucune source pour l'instant",
          description:
            "Les sources apparaissent avec votre première importation : chaque application et chaque appareil qui a enregistré vos données devient une source.",
          link: "Voir les importations",
        },
      },
    ];

    /** Opens the sources page in `lng`, whose heading is `title`. */
    async function openTranslatedPage(lng: string, title: string) {
      const i18n = await initI18n();
      await i18n.changeLanguage(lng);
      return openSourcesPage(title);
    }

    /** Answers every change of a source with 404 not_found. */
    function answerNotFound() {
      server.use(
        http.patch(`${sourcesPath}/:id`, () =>
          problemResponse({
            title: "Not Found",
            status: 404,
            code: "not_found",
          }),
        ),
      );
    }

    /**
     * A source renamed by its user and known by its name only, which shows
     * the name it was received as without a device model.
     */
    const bathroomScale: Source = {
      ...scale,
      id: 6,
      displayName: "Bathroom scale",
      name: "Withings Body+",
      firstSeenAt: "2025-01-15T08:00:00Z",
      lastSeenAt: "2026-11-09T07:00:00Z",
      sampleCount: 730,
    };

    it.each(languages)(
      "given the app in $lng, then the page, its table, the kinds, the new mark, what each source is received as, the dates and the numbers are translated",
      async ({ lng, title, description, columns, rows }) => {
        fakeSources([...allSources, bathroomScale]);
        await openTranslatedPage(lng, title);

        expect(screen.getByText(description)).toBeInTheDocument();
        const table = await screen.findByRole("table", { name: title });
        expect(
          within(table)
            .getAllByRole("columnheader")
            .map((header) => header.textContent),
        ).toEqual(columns);
        expect((await sourceRows(title)).map(cellTexts)).toEqual(rows);
      },
    );

    it.each(languages)(
      "given the app in $lng, then the actions menu, the renaming, its validation and its errors are translated",
      async ({ lng, title, actions, menu, rename, notFound }) => {
        const user = userEvent.setup();
        fakeSources();
        answerNotFound();
        await openTranslatedPage(lng, title);

        const opened = await openActions(user, "My watch", actions);
        expect(
          within(opened)
            .getAllByRole("menuitem")
            .map((item) => item.textContent),
        ).toEqual([menu.rename, menu.kind, menu.delete]);
        await user.click(
          within(opened).getByRole("menuitem", { name: menu.rename }),
        );
        const dialog = await screen.findByRole("dialog", {
          name: rename.title,
        });
        expect(dialog).toHaveAccessibleDescription(rename.description);
        const name = within(dialog).getByRole("textbox", {
          name: rename.name,
        });
        const submit = within(dialog).getByRole("button", {
          name: rename.submit,
        });
        expect(
          within(dialog).getByRole("button", { name: rename.cancel }),
        ).toBeInTheDocument();

        await user.clear(name);
        await user.click(submit);
        expect(name).toHaveAccessibleDescription(rename.required);
        await user.type(name, "a".repeat(65));
        expect(name).toHaveAccessibleDescription(rename.tooLong);
        await user.clear(name);
        await user.type(name, "Running watch");
        await user.click(submit);
        expect(await within(dialog).findByRole("alert")).toHaveTextContent(
          notFound,
        );
      },
    );

    it.each(languages)(
      "given the app in $lng, then the change of a kind, its eight kinds and its errors are translated",
      async ({ lng, title, actions, menu, kind, notFound }) => {
        const user = userEvent.setup();
        fakeSources();
        answerNotFound();
        await openTranslatedPage(lng, title);

        const opened = await openActions(user, "My watch", actions);
        await user.click(
          within(opened).getByRole("menuitem", { name: menu.kind }),
        );
        const dialog = await screen.findByRole("dialog", { name: kind.title });
        expect(dialog).toHaveAccessibleDescription(kind.description);
        const select = within(dialog).getByRole("combobox", {
          name: kind.label,
        });
        expect(
          within(select)
            .getAllByRole("option")
            .map((option) => option.textContent),
        ).toEqual(kind.options);
        expect(
          within(dialog).getByRole("button", { name: kind.cancel }),
        ).toBeInTheDocument();

        await user.selectOptions(select, "phone");
        await user.click(
          within(dialog).getByRole("button", { name: kind.submit }),
        );
        expect(await within(dialog).findByRole("alert")).toHaveTextContent(
          notFound,
        );
      },
    );

    it.each(languages)(
      "given the app in $lng and a user without sources, then the empty state and its link are translated",
      async ({ lng, title, empty }) => {
        fakeSources([]);
        await openTranslatedPage(lng, title);

        const region = await screen.findByRole("region", {
          name: empty.title,
        });
        expect(region).toHaveTextContent(empty.description);
        expect(
          within(region).getByRole("link", { name: empty.link }),
        ).toHaveAttribute("href", "/imports");
      },
    );
  });
});
