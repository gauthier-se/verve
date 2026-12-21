import { describe, expect, it } from "vitest";

import {
  keepPreference,
  offersSwitch,
  parseMismatch,
  type TimezoneMismatch,
  trackMismatch,
} from "@/lib/timezone-mismatch";

/** The moment the app first loads in the tests. */
const loadedAt = new Date("2026-12-01T09:00:00Z");

/** One hour, in milliseconds. */
const hour = 60 * 60 * 1000;

/** `ms` after `loadedAt`. */
function after(ms: number): Date {
  return new Date(loadedAt.getTime() + ms);
}

/** The zones of a user in Paris whose browser is in New York. */
const inNewYork = { preference: "Europe/Paris", browser: "America/New_York" };

/** The entry of a browser in New York since `loadedAt`. */
const newYorkSinceLoad: TimezoneMismatch = {
  zone: "America/New_York",
  since: "2026-12-01T09:00:00.000Z",
  kept: false,
};

describe("trackMismatch", () => {
  it("given a user in Europe/Paris and a browser in America/New_York, when the app loads, then the entry holds the zone of the browser and since when it differs", () => {
    expect(trackMismatch(null, inNewYork, loadedAt)).toEqual(newYorkSinceLoad);
  });

  it("given a mismatch, when the app loads again with the same zone of the browser, then the entry still counts from the first load", () => {
    expect(trackMismatch(newYorkSinceLoad, inNewYork, after(5 * hour))).toEqual(
      newYorkSinceLoad,
    );
  });

  it("given a mismatch, when the browser moves to another zone that differs from the preference, then the entry counts from now", () => {
    const now = after(30 * hour);

    expect(
      trackMismatch(
        newYorkSinceLoad,
        { preference: "Europe/Paris", browser: "America/Chicago" },
        now,
      ),
    ).toEqual({
      zone: "America/Chicago",
      since: "2026-12-02T15:00:00.000Z",
      kept: false,
    });
  });

  it.each([
    {
      name: "the zone of the browser matches the preference again",
      zones: { preference: "Europe/Paris", browser: "Europe/Paris" },
    },
    {
      name: "the preference becomes the zone of the browser",
      zones: { preference: "America/New_York", browser: "America/New_York" },
    },
  ])("given a mismatch, when $name, then the entry is removed", ({ zones }) => {
    expect(trackMismatch(newYorkSinceLoad, zones, after(hour))).toBeNull();
    expect(
      trackMismatch({ ...newYorkSinceLoad, kept: true }, zones, after(hour)),
    ).toBeNull();
  });

  it("given zones that match and no entry, when the app loads, then there is no entry", () => {
    expect(
      trackMismatch(
        null,
        { preference: "Europe/Paris", browser: "Europe/Paris" },
        loadedAt,
      ),
    ).toBeNull();
  });

  it("given a user without a timezone, when the app loads, then there is no entry and nothing to offer", () => {
    const zones = { preference: null, browser: "America/New_York" };

    expect(trackMismatch(null, zones, loadedAt)).toBeNull();
    expect(trackMismatch(newYorkSinceLoad, zones, after(48 * hour))).toBeNull();
  });
});

describe("offersSwitch", () => {
  it("given a new mismatch, then it offers no switch before 24 hours", () => {
    const entry = trackMismatch(null, inNewYork, loadedAt);

    expect(offersSwitch(entry, loadedAt)).toBe(false);
    expect(offersSwitch(entry, after(24 * hour - 1))).toBe(false);
  });

  it("given a mismatch with the same zone of the browser for 24 hours, then it offers to switch", () => {
    expect(offersSwitch(newYorkSinceLoad, after(24 * hour))).toBe(true);
    expect(offersSwitch(newYorkSinceLoad, after(72 * hour))).toBe(true);
  });

  it("given no entry, then it offers no switch", () => {
    expect(offersSwitch(null, after(72 * hour))).toBe(false);
  });

  it("given an entry that starts after now, as when the clock went back, then it offers no switch", () => {
    expect(offersSwitch(newYorkSinceLoad, after(-48 * hour))).toBe(false);
  });
});

describe("keepPreference", () => {
  it("given the offer, when the user keeps their preference, then it is offered no more while the zone of the browser stays", () => {
    const kept = keepPreference(newYorkSinceLoad);
    const later = after(96 * hour);

    expect(offersSwitch(kept, after(24 * hour))).toBe(false);
    const reloaded = trackMismatch(kept, inNewYork, later);
    expect(reloaded).toEqual(kept);
    expect(offersSwitch(reloaded, later)).toBe(false);
  });

  it("given a kept preference, when the zone of the browser changes again, then the switch is offered 24 hours later", () => {
    const kept = keepPreference(newYorkSinceLoad);
    const movedAt = after(48 * hour);
    const inChicago = {
      preference: "Europe/Paris",
      browser: "America/Chicago",
    };

    const moved = trackMismatch(kept, inChicago, movedAt);

    expect(moved).toEqual({
      zone: "America/Chicago",
      since: movedAt.toISOString(),
      kept: false,
    });
    expect(offersSwitch(moved, movedAt)).toBe(false);
    expect(
      offersSwitch(
        trackMismatch(moved, inChicago, after(72 * hour)),
        after(72 * hour),
      ),
    ).toBe(true);
  });
});

describe("without an action of the user", () => {
  it("given a mismatch that lasts for weeks, when the app loads day after day, then the preference stays as it is and the switch is only offered", () => {
    const zones = { ...inNewYork };
    let entry: TimezoneMismatch | null = null;

    for (let day = 0; day <= 30; day++) {
      const now = after(day * 24 * hour);
      entry = trackMismatch(entry, zones, now);
      expect(offersSwitch(entry, now)).toBe(day >= 1);
    }

    expect(zones).toEqual({
      preference: "Europe/Paris",
      browser: "America/New_York",
    });
    expect(entry).toEqual(newYorkSinceLoad);
  });
});

describe("parseMismatch", () => {
  it("given a stored entry, then it reads it back", () => {
    expect(parseMismatch(JSON.stringify(newYorkSinceLoad))).toEqual(
      newYorkSinceLoad,
    );
  });

  it.each([
    { name: "no entry", raw: null },
    { name: "text that is not JSON", raw: "America/New_York" },
    { name: "JSON that is not an object", raw: "[]" },
    {
      name: "an entry without a zone",
      raw: JSON.stringify({ since: newYorkSinceLoad.since, kept: false }),
    },
    {
      name: "an entry whose since is not a time",
      raw: JSON.stringify({ ...newYorkSinceLoad, since: "yesterday" }),
    },
    {
      name: "an entry whose kept is not a boolean",
      raw: JSON.stringify({ ...newYorkSinceLoad, kept: "no" }),
    },
  ])("given $name, then there is no entry", ({ raw }) => {
    expect(parseMismatch(raw)).toBeNull();
  });
});
