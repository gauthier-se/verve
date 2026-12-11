import { http, HttpResponse } from "msw";

import type {
  Metric,
  MetricPriorities,
  MetricSource,
  SetMetricSourcesInputBody,
} from "@/api/generated";
import { problemResponse } from "@/test/problem";
import { server } from "@/test/server";
import {
  alexPhone,
  autoExport,
  healthApp,
  myFitnessPal,
  myWatch,
  scale,
} from "@/test/sources";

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

/** The path of the priorities of the sources of the type of `key`. */
export function metricSourcesPath(key: string) {
  return `${metricsPath}/${key}/sources`;
}

/** A source as the priorities of a type list it. */
function metricSource({ id, displayName, kind }: MetricSource): MetricSource {
  return { id, displayName, kind };
}

/**
 * The priorities of the body mass: the scale first, then a nutrition app and
 * the entries made by hand, and the phone ignored.
 */
export const bodyMassPriorities: MetricPriorities = {
  order: [scale, myFitnessPal, healthApp].map(metricSource),
  ignored: [alexPhone].map(metricSource),
  combine: false,
};

/**
 * The priorities of the step count, in the default order of the activity
 * types, without an ignored source.
 */
export const stepCountPriorities: MetricPriorities = {
  order: [autoExport, myWatch, alexPhone, healthApp].map(metricSource),
  ignored: [],
  combine: false,
};

/** A change of the priorities of a type that the app sent. */
export interface PrioritiesUpdate {
  type: string;
  body: SetMetricSourcesInputBody;
}

/**
 * Fakes GET and PUT /api/v1/metrics/{type}/sources with the priorities of
 * each type of `priorities`, by its key: any other type answers 404
 * not_found. PUT answers the sources it names, among those of the type, in
 * the order given, and GET answers them from then on. Returns the changes it
 * receives.
 */
export function fakeMetricSources(
  priorities: Record<string, MetricPriorities> = {
    body_mass: bodyMassPriorities,
    step_count: stepCountPriorities,
  },
) {
  const stored = new Map(Object.entries(priorities));
  const updates: PrioritiesUpdate[] = [];
  const notFound = () =>
    problemResponse({ title: "Not Found", status: 404, code: "not_found" });

  server.use(
    http.get<{ type: string }>(`${metricsPath}/:type/sources`, ({ params }) => {
      const found = stored.get(params.type);
      return found === undefined ? notFound() : HttpResponse.json(found);
    }),
    http.put<{ type: string }, SetMetricSourcesInputBody>(
      `${metricsPath}/:type/sources`,
      async ({ params, request }) => {
        const body = await request.json();
        updates.push({ type: params.type, body });
        const found = stored.get(params.type);
        if (found === undefined) {
          return notFound();
        }
        const sources = [...found.order, ...found.ignored];
        const byId = (id: number) => {
          const source = sources.find((candidate) => candidate.id === id);
          if (source === undefined) {
            throw new Error(`no source ${String(id)} for ${params.type}`);
          }
          return source;
        };
        const saved: MetricPriorities = {
          order: body.order.map(byId),
          ignored: body.ignored.map(byId),
          combine: body.combine,
        };
        stored.set(params.type, saved);
        return HttpResponse.json(saved);
      },
    ),
  );

  return { updates };
}
