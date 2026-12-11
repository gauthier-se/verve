import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { problemResponse } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { fakeAuth, member, server } from "@/test/server";
import {
  autoExport,
  fakeSources,
  fakeSourceUpdates,
  healthApp,
  myWatch,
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
 * cell of its actions.
 */
function cellTexts(row: HTMLElement) {
  return within(row)
    .getAllByRole("cell")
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
    it("given a source, then its actions menu offers to rename it and to change its kind", async () => {
      const user = userEvent.setup();
      fakeSources();
      await openSourcesPage();

      const menu = await openActions(user, "My watch");

      expect(
        within(menu)
          .getAllByRole("menuitem")
          .map((item) => item.textContent),
      ).toEqual(["Rename", "Change kind"]);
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
});
