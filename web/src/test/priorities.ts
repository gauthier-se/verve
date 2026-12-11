import { http, HttpResponse } from "msw";

import type { Metric } from "@/api/generated";
import { server } from "@/test/server";

/** The path of the metric types and the data availability of the user. */
export const metricsPath = "/api/v1/metrics";

/** The data of a type that the user has samples of. */
const someData = {
  count: 1_200,
  firstAt: "2024-03-02T08:00:00Z",
  lastAt: "2026-11-11T07:00:00Z",
};

/** The step count, cumulative, which the user has data of. */
export const stepCount: Metric = {
  key: "step_count",
  identifier: "HKQuantityTypeIdentifierStepCount",
  curated: true,
  aggregation: "cumulative",
  group: "activity",
  kind: "quantity",
  unit: "count",
  values: [],
  availability: someData,
};

/** The body mass, a discrete quantity, which the user has data of. */
export const bodyMass: Metric = {
  key: "body_mass",
  identifier: "HKQuantityTypeIdentifierBodyMass",
  curated: true,
  aggregation: "discrete",
  group: "body",
  kind: "quantity",
  unit: "kg",
  values: [],
  availability: someData,
};

/**
 * The sleep analysis, a category type whose aggregation is discrete, which
 * the user has data of.
 */
export const sleepAnalysis: Metric = {
  key: "sleep_analysis",
  identifier: "HKCategoryTypeIdentifierSleepAnalysis",
  curated: true,
  aggregation: "discrete",
  group: "sleep",
  kind: "category",
  unit: "count",
  values: ["in_bed", "asleep_unspecified", "awake"],
  availability: someData,
};

/** The heart rate, a discrete quantity, which the user has no data of. */
export const heartRate: Metric = {
  key: "heart_rate",
  identifier: "HKQuantityTypeIdentifierHeartRate",
  curated: true,
  aggregation: "discrete",
  group: "heart",
  kind: "quantity",
  unit: "count/min",
  values: [],
  availability: null,
};

/**
 * The UV exposure, a type that the catalog does not list, created when its
 * data was first seen.
 */
export const uvExposure: Metric = {
  key: "uv_exposure",
  identifier: "HKQuantityTypeIdentifierUVExposure",
  curated: false,
  aggregation: "discrete",
  group: "other",
  kind: "quantity",
  unit: "count",
  values: [],
  availability: someData,
};

/** The types that GET /api/v1/metrics lists, sorted by id. */
export const allMetrics = [
  stepCount,
  heartRate,
  bodyMass,
  sleepAnalysis,
  uvExposure,
];

/** Fakes GET /api/v1/metrics with `metrics`, in the order given. */
export function fakeMetrics(metrics: Metric[] = allMetrics) {
  server.use(
    http.get(metricsPath, () => HttpResponse.json({ items: metrics })),
  );
}
