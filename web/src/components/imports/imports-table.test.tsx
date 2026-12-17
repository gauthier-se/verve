import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Import } from "@/api/generated";
import { initI18n } from "@/i18n";
import { completedImport, fakeImports, zeroCounters } from "@/test/imports";
import { startInLanguage } from "@/test/language";
import { renderRoute } from "@/test/render";
import { fakeAuth, member, server } from "@/test/server";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-11T12:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

/** A Health Auto Export request of the run `sessionId`, `hour` o'clock. */
function request(
  id: number,
  hour: number,
  sessionId: string | undefined,
  overrides: Partial<Import> = {},
): Import {
  return {
    id,
    origin: "hae",
    status: "completed",
    client: {
      name: "Health Auto Export",
      automationName: "Hourly sync",
      ...(sessionId !== undefined && { sessionId }),
    },
    tokenName: "Phone",
    createdAt: `2026-11-10T${String(hour).padStart(2, "0")}:00:00Z`,
    startedAt: `2026-11-10T${String(hour).padStart(2, "0")}:00:01Z`,
    finishedAt: `2026-11-10T${String(hour).padStart(2, "0")}:00:03Z`,
    report: {
      total: { ...zeroCounters, received: 10, inserted: 10 },
      types: {},
      workouts: {},
      errors: [],
    },
    ...overrides,
  };
}

function normalize(text: string | null) {
  return (text ?? "").replace(/\s+/g, " ");
}

async function openImportsPage() {
  server.use(...fakeAuth({ user: member, signedIn: true }));
  renderRoute("/imports");
  await screen.findByRole("heading", { level: 1, name: "Imports" });
}

async function findImportRows() {
  const table = await screen.findByRole("table", { name: "Imports" });
  return within(table).getAllByRole("row").slice(1);
}

function cellTexts(row: HTMLElement) {
  return within(row)
    .getAllByRole("cell")
    .map((cell) => normalize(cell.textContent));
}

const threeRequests = [
  request(3, 9, "run-1", {
    report: {
      total: { ...zeroCounters, received: 30, inserted: 20, duplicates: 10 },
      types: {},
      workouts: {},
      errors: [],
    },
  }),
  request(2, 8, "run-1"),
  request(1, 7, "run-1"),
];

describe("imports table", () => {
  it("given an import of origin hae with an automationName, then its row shows that name as its client with the name of its token", async () => {
    fakeImports([request(1, 7, undefined)]);
    await openImportsPage();

    const [row] = await findImportRows();
    expect(row && cellTexts(row)[1]).toBe("Hourly syncvia Phone");
  });

  it("given an import of another origin, then its client is unchanged", async () => {
    fakeImports([completedImport]);
    await openImportsPage();

    const [row] = await findImportRows();
    expect(row && cellTexts(row)[1]).toBe("Verve for iOS 1.0.0via iPhone");
  });

  it("given consecutive imports of one sessionId, then they show as one row with the count, the newest date, the summed counters and the status", async () => {
    fakeImports([...threeRequests, completedImport]);
    await openImportsPage();

    const rows = await findImportRows();
    expect(rows).toHaveLength(2);
    const [group] = rows;
    expect(group && cellTexts(group)).toEqual([
      "Health Auto Export",
      "Hourly sync3 requests",
      "Nov 10, 2026, 10:00 AM",
      "",
      "Completed",
      "50",
      "40",
      "0",
      "10",
      "0",
      "",
    ]);
  });

  it("given a group with a request that failed, then its status is failed", async () => {
    fakeImports([
      request(2, 8, "run-1", { status: "failed" }),
      request(1, 7, "run-1"),
    ]);
    await openImportsPage();

    const [group] = await findImportRows();
    expect(group && cellTexts(group)[4]).toBe("Failed");
  });

  it("given a group, when the user expands it with the mouse, then it shows the row of each import, which opens its drawer", async () => {
    const user = userEvent.setup();
    fakeImports(threeRequests);
    await openImportsPage();

    const toggle = await screen.findByRole("button", {
      name: "3 requests of Hourly sync",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const rows = await findImportRows();
    expect(rows).toHaveLength(4);
    expect(rows.slice(1).map((row) => cellTexts(row)[2])).toEqual([
      "Nov 10, 2026, 10:00 AM",
      "Nov 10, 2026, 9:00 AM",
      "Nov 10, 2026, 8:00 AM",
    ]);
    const second = rows[2];
    if (second === undefined) {
      throw new Error("the second import is not shown");
    }
    await user.click(within(second).getByRole("button", { name: /Details/ }));
    expect(
      await screen.findByRole("dialog", { name: /Import of Nov 10, 2026/ }),
    ).toBeInTheDocument();
  });

  it("given a group, when the user expands and collapses it with the keyboard, then its imports show and hide", async () => {
    const user = userEvent.setup();
    fakeImports(threeRequests);
    await openImportsPage();

    const toggle = await screen.findByRole("button", {
      name: "3 requests of Hourly sync",
    });
    toggle.focus();
    await user.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(await findImportRows()).toHaveLength(4);

    await user.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(await findImportRows()).toHaveLength(1);
  });

  it("given an import whose sessionId no neighbor shares, or without sessionId, then it is a row of its own", async () => {
    fakeImports([
      request(3, 9, "run-1"),
      request(2, 8, "run-2"),
      request(1, 7, undefined),
    ]);
    await openImportsPage();

    const rows = await findImportRows();
    expect(rows).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /requests of/ })).toBeNull();
  });

  it("given a run whose imports span two pages, when the next page loads, then its first imports of that session join the group", async () => {
    const user = userEvent.setup();
    fakeImports(threeRequests, { pageSize: 2 });
    await openImportsPage();

    await screen.findByRole("button", { name: "2 requests of Hourly sync" });
    await user.click(screen.getByRole("button", { name: "Show more" }));

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "3 requests of Hourly sync" }),
      ).toBeInTheDocument();
    });
    expect(await findImportRows()).toHaveLength(1);
  });

  it("given French, then the group is named with the plural of its requests", async () => {
    const i18n = await startInLanguage("fr");
    fakeImports(threeRequests);
    server.use(...fakeAuth({ user: member, signedIn: true }));
    renderRoute("/imports");

    expect(
      await screen.findByRole("button", {
        name: "3 requêtes de Hourly sync",
      }),
    ).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Importations" });
    const group = within(table).getAllByRole("row")[1];
    expect(group && cellTexts(group)[1]).toBe("Hourly sync3 requêtes");
    await i18n.changeLanguage("en");
  });

  it("given a group of two requests in English and French, then the count has its plural", async () => {
    const i18n = await initI18n();

    expect(i18n.t("imports.group.requests", { count: 2, lng: "en" })).toBe(
      "2 requests",
    );
    expect(i18n.t("imports.group.requests", { count: 1, lng: "en" })).toBe(
      "1 request",
    );
    expect(i18n.t("imports.group.requests", { count: 2, lng: "fr" })).toBe(
      "2 requêtes",
    );
    expect(i18n.t("imports.group.requests", { count: 1, lng: "fr" })).toBe(
      "1 requête",
    );
  });
});
