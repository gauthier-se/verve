import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { problemResponse } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { fakeAuth, member, server } from "@/test/server";
import { fakeSources, scale, sourcesPath } from "@/test/sources";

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
});
