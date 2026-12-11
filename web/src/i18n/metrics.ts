import type { i18n } from "i18next";

import type Resources from "@/i18n/resources";

type MetricKey = keyof Resources["metrics"];

/**
 * The translated name of the metric type of `key`, or undefined for a key
 * that the translations do not hold, such as that of an uncurated type.
 */
export function translatedMetricName(
  key: string,
  i18n: i18n,
): string | undefined {
  return isTranslatedMetric(key, i18n)
    ? i18n.t(`${key}.name`, { ns: "metrics" })
    : undefined;
}

function isTranslatedMetric(key: string, i18n: i18n): key is MetricKey {
  return i18n.exists(`${key}.name`, { ns: "metrics" });
}
