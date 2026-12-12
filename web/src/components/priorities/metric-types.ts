import type { i18n } from "i18next";

import type { Metric } from "@/api/generated";
import { translatedMetricName } from "@/i18n/metrics";

/** A metric type with the name that the app shows for it. */
export interface NamedMetric {
  metric: Metric;
  name: string;
}

/**
 * The name of a metric type: its translated name, or the identifier of an
 * uncurated type, which has no translation.
 */
export function metricName(metric: Metric, i18n: i18n): string {
  const translated = metric.curated
    ? translatedMetricName(metric.key, i18n)
    : undefined;
  return translated ?? metric.identifier;
}

/**
 * `metrics` with their name, sorted by name for the language of `i18n`, then
 * by key.
 */
export function namedTypes(metrics: Metric[], i18n: i18n): NamedMetric[] {
  const collator = new Intl.Collator(i18n.language);
  return metrics
    .map((metric) => ({ metric, name: metricName(metric, i18n) }))
    .sort(
      (a, b) =>
        collator.compare(a.name, b.name) ||
        collator.compare(a.metric.key, b.metric.key),
    );
}

/**
 * The types of `metrics` that the user has data of, with their name, sorted
 * by name for the language of `i18n`, then by key.
 */
export function typesWithData(metrics: Metric[], i18n: i18n): NamedMetric[] {
  return namedTypes(
    metrics.filter((metric) => metric.availability !== null),
    i18n,
  );
}

/**
 * Tells whether `metric` is a discrete quantity type, the only kind whose
 * sources can be combined.
 */
export function isDiscrete(metric: Metric): boolean {
  return metric.kind === "quantity" && metric.aggregation === "discrete";
}
