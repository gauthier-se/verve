import { describe, expect, it } from "vitest";

import {
  formatBytes,
  formatDate,
  formatDuration,
  formatNumber,
} from "@/i18n/format";

describe("formatDuration", () => {
  it.each([
    { seconds: 27120, lng: "en", expected: "7h 32m" },
    { seconds: 27120, lng: "fr", expected: "7 h 32 min" },
    { seconds: 45, lng: "en", expected: "45s" },
    { seconds: 45, lng: "fr", expected: "45 s" },
    { seconds: 3600, lng: "en", expected: "1h" },
    { seconds: 3600, lng: "fr", expected: "1 h" },
    { seconds: 90, lng: "en", expected: "1m 30s" },
    { seconds: 90, lng: "fr", expected: "1 min 30 s" },
    { seconds: 1200, lng: "en", expected: "20m" },
    { seconds: 1200, lng: "fr", expected: "20 min" },
  ])(
    "given $seconds seconds, when formatDuration runs in $lng, then it returns $expected",
    ({ seconds, lng, expected }) => {
      expect(formatDuration(seconds, lng)).toBe(expected);
    },
  );
});

describe("formatNumber", () => {
  it.each([
    { lng: "en", expected: "2,150.5" },
    // French groups thousands with a narrow no-break space.
    { lng: "fr", expected: "2 150,5" },
  ])(
    "given 2150.5, when formatNumber runs in $lng, then it equals the Intl.NumberFormat output $expected",
    ({ lng, expected }) => {
      expect(formatNumber(2150.5, lng)).toBe(expected);
      expect(formatNumber(2150.5, lng)).toBe(
        new Intl.NumberFormat(lng).format(2150.5),
      );
    },
  );

  it("given Intl options, when formatting, then they are passed to Intl.NumberFormat", () => {
    expect(formatNumber(0.25, "en", { style: "percent" })).toBe("25%");
  });
});

describe("formatDate", () => {
  const date = new Date(Date.UTC(2026, 9, 26, 12));

  it.each([
    { lng: "en", expected: "10/26/2026" },
    { lng: "fr", expected: "26/10/2026" },
  ])(
    "given a date, when formatDate runs in $lng, then it equals the Intl.DateTimeFormat output $expected",
    ({ lng, expected }) => {
      expect(formatDate(date, lng)).toBe(expected);
      expect(formatDate(date, lng)).toBe(
        new Intl.DateTimeFormat(lng).format(date),
      );
    },
  );

  it("given Intl options, when formatting, then they are passed to Intl.DateTimeFormat", () => {
    expect(formatDate(date, "fr", { dateStyle: "long", timeZone: "UTC" })).toBe(
      "26 octobre 2026",
    );
  });
});

describe("formatBytes", () => {
  it.each([
    { bytes: 0, lng: "en", expected: "0 bytes" },
    { bytes: 0, lng: "fr", expected: "0 octet" },
    { bytes: 512, lng: "en", expected: "512 bytes" },
    { bytes: 512, lng: "fr", expected: "512 octets" },
    { bytes: 1_000, lng: "en", expected: "1 kB" },
    { bytes: 911_360, lng: "en", expected: "911.4 kB" },
    { bytes: 911_360, lng: "fr", expected: "911,4 ko" },
    { bytes: 219_753_000, lng: "en", expected: "219.8 MB" },
    { bytes: 219_753_000, lng: "fr", expected: "219,8 Mo" },
    { bytes: 6_153_084_420, lng: "en", expected: "6.2 GB" },
    { bytes: 1_500_000_000_000, lng: "en", expected: "1.5 TB" },
    { bytes: 2_000_000_000_000_000, lng: "en", expected: "2 PB" },
  ])(
    "given $bytes bytes, when formatBytes runs in $lng, then it returns $expected",
    ({ bytes, lng, expected }) => {
      // French separates the number from its unit with a no-break space.
      expect(formatBytes(bytes, lng).replace(/\s/gu, " ")).toBe(expected);
    },
  );

  it.each([
    { bytes: 999_960, expected: "1 MB" },
    { bytes: 999_949, expected: "999.9 kB" },
  ])(
    "given $bytes bytes, close to the next unit, when formatBytes runs, then it returns $expected rather than 1,000 of the smaller unit",
    ({ bytes, expected }) => {
      expect(formatBytes(bytes, "en")).toBe(expected);
    },
  );
});
