import { http, HttpResponse } from "msw";

import type { Source } from "@/api/generated";
import { server } from "@/test/server";

/** The path of the sources of the current user. */
export const sourcesPath = "/api/v1/sources";

/**
 * A watch renamed by its user, first seen long ago, last seen on the morning
 * of November 11 in Paris.
 */
export const myWatch: Source = {
  id: 1,
  displayName: "My watch",
  name: "Alex's Apple Watch",
  deviceModel: "Watch",
  kind: "watch",
  kindSetByUser: false,
  firstSeenAt: "2024-03-02T08:00:00Z",
  lastSeenAt: "2026-11-11T07:00:00Z",
  sampleCount: 4_812_345,
  mergedInto: null,
};

/**
 * A phone under the name it was received with, first seen on December 31 in
 * UTC, already January 1 in Paris, and last seen on November 10 in UTC,
 * already November 11 in Paris.
 */
export const alexPhone: Source = {
  id: 2,
  displayName: "Alex's iPhone",
  name: "Alex's iPhone",
  deviceModel: "iPhone",
  kind: "phone",
  kindSetByUser: false,
  firstSeenAt: "2023-12-31T23:30:00Z",
  lastSeenAt: "2026-11-10T23:30:00Z",
  sampleCount: 1_250_000,
  mergedInto: null,
};

/** The Health app of the phone, whose name is its display name. */
export const healthApp: Source = {
  id: 3,
  displayName: "Health",
  name: "Health",
  deviceModel: "iPhone",
  kind: "manual",
  kindSetByUser: false,
  firstSeenAt: "2025-06-01T10:00:00Z",
  lastSeenAt: "2026-10-20T10:00:00Z",
  sampleCount: 42,
  mergedInto: null,
};

/**
 * A scale known by its name only, first seen 3 days before the time of the
 * tests, whose kind its user set.
 */
export const scale: Source = {
  id: 4,
  displayName: "Withings",
  name: "Withings",
  deviceModel: "",
  kind: "scale",
  kindSetByUser: true,
  firstSeenAt: "2026-11-08T09:00:00Z",
  lastSeenAt: "2026-11-11T06:30:00Z",
  sampleCount: 12,
  mergedInto: null,
};

/**
 * The synthetic source of Health Auto Export, first seen 8 days before the
 * time of the tests, without samples.
 */
export const autoExport: Source = {
  id: 5,
  displayName: "Health Auto Export",
  name: "Health Auto Export",
  deviceModel: "",
  kind: "aggregated",
  kindSetByUser: false,
  firstSeenAt: "2026-11-03T11:00:00Z",
  lastSeenAt: "2026-11-11T05:00:00Z",
  sampleCount: 0,
  mergedInto: null,
};

/** The sources of the user, sorted by id, as the server lists them. */
export const allSources = [myWatch, alexPhone, healthApp, scale, autoExport];

/** Fakes GET /api/v1/sources with `sources`, in the order given. */
export function fakeSources(sources: Source[] = allSources) {
  server.use(
    http.get(sourcesPath, () => HttpResponse.json({ items: sources })),
  );
}
