import { describe, expect, it } from "vitest";

import type { ImportSummary } from "@/api/generated";
import { groupImports } from "@/components/imports/group-imports";
import { zeroCounters } from "@/test/imports";

/** A Health Auto Export request of the run `sessionId`, completed. */
function request(
  id: number,
  sessionId: string | undefined,
  overrides: Partial<ImportSummary> = {},
): ImportSummary {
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
    createdAt: `2026-11-10T${String(20 - id).padStart(2, "0")}:00:00Z`,
    report: { total: { ...zeroCounters, received: id, inserted: id } },
    ...overrides,
  };
}

describe("groupImports", () => {
  it("given consecutive imports of one sessionId, then they are one group with the origin, automation, count, newest date and summed counters", () => {
    const entries = groupImports([
      request(3, "run-1"),
      request(2, "run-1"),
      request(1, "run-1"),
    ]);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: "group",
      origin: "hae",
      automationName: "Hourly sync",
      createdAt: "2026-11-10T17:00:00Z",
      status: "completed",
      total: { ...zeroCounters, received: 6, inserted: 6 },
    });
    expect(
      entries[0]?.kind === "group" && entries[0].imports.map((i) => i.id),
    ).toEqual([3, 2, 1]);
  });

  it.each([
    {
      name: "one is queued, then queued",
      statuses: ["completed", "queued", "failed"],
      want: "queued",
    },
    {
      name: "one is running, then running",
      statuses: ["completed", "running", "failed"],
      want: "running",
    },
    {
      name: "one failed and none is active, then failed",
      statuses: ["completed", "cancelled", "failed"],
      want: "failed",
    },
    {
      name: "one was cancelled and none failed, then cancelled",
      statuses: ["completed", "cancelled", "completed"],
      want: "cancelled",
    },
    {
      name: "all completed, then completed",
      statuses: ["completed", "completed"],
      want: "completed",
    },
  ] as const)(
    "given a group where $name",
    ({ statuses, want }) => {
      const entries = groupImports(
        statuses.map((status, i) =>
          request(statuses.length - i, "run-1", { status }),
        ),
      );

      expect(entries[0]).toMatchObject({ kind: "group", status: want });
    },
  );

  it("given an import whose sessionId no neighbor shares, then it is a row of its own", () => {
    const entries = groupImports([
      request(3, "run-1"),
      request(2, "run-2"),
      request(1, "run-1"),
    ]);

    expect(entries.map((entry) => entry.kind)).toEqual([
      "single",
      "single",
      "single",
    ]);
  });

  it("given imports without sessionId, then each is a row of its own", () => {
    const entries = groupImports([
      request(2, undefined),
      request(1, undefined),
    ]);

    expect(entries.map((entry) => entry.kind)).toEqual(["single", "single"]);
  });

  it("given a run whose imports span two pages, when the next page is loaded, then its first imports of that session join the group", () => {
    const firstPage = [request(4, "run-1"), request(3, "run-1")];
    const nextPage = [request(2, "run-1"), request(1, "run-2")];

    const before = groupImports(firstPage);
    const after = groupImports([...firstPage, ...nextPage]);

    expect(before[0]).toMatchObject({ kind: "group" });
    expect(before[0]?.kind === "group" && before[0].imports).toHaveLength(2);
    expect(after).toHaveLength(2);
    expect(after[0]?.kind === "group" && after[0].imports).toHaveLength(3);
    expect(after[1]).toMatchObject({ kind: "single" });
  });

  it("given two runs of the same sessionId apart, then their groups have distinct keys", () => {
    const entries = groupImports([
      request(4, "run-1"),
      request(3, "run-1"),
      request(2, "run-2"),
      request(1, "run-1"),
      request(0, "run-1"),
    ]);

    const keys = entries.map((entry) => entry.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
