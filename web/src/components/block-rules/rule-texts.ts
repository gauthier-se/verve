import type { i18n, TFunction } from "i18next";

import type { BlockedRecord, BlockRule, Metric } from "@/api/generated";
import { metricName } from "@/components/priorities/metric-types";
import { activityName } from "@/i18n/activities";
import { formatDate, formatNumber } from "@/i18n/format";
import { translatedMetricName } from "@/i18n/metrics";

/** The metric types of `GET /api/v1/metrics`, by key. */
export type MetricsByKey = ReadonlyMap<string, Metric>;

/** `metrics` by key. */
export function metricsByKey(metrics: Metric[]): MetricsByKey {
  return new Map(metrics.map((metric) => [metric.key, metric]));
}

/** The name of the level of a rule. */
export function levelLabel(t: TFunction, level: BlockRule["level"]): string {
  switch (level) {
    case "record":
      return t("blockRules.levels.record");
    case "source":
      return t("blockRules.levels.source");
    case "type":
      return t("blockRules.levels.type");
    case "sourceAndType":
      return t("blockRules.levels.sourceAndType");
  }
}

/** The name of the origin of a rule. */
export function originLabel(t: TFunction, origin: BlockRule["origin"]): string {
  switch (origin) {
    case "manual":
      return t("blockRules.origins.manual");
    case "deletion":
      return t("blockRules.origins.deletion");
  }
}

/**
 * The name of the metric type of `key`: the name of its type in `metrics`,
 * or its translated name, or the key itself for a type that neither knows.
 */
export function typeName(key: string, metrics: MetricsByKey, i18n: i18n) {
  const metric = metrics.get(key);
  return metric === undefined
    ? (translatedMetricName(key, i18n) ?? key)
    : metricName(metric, i18n);
}

/** Formats `iso` as a day in `timeZone`, the timezone of the browser if null. */
export function formatDay(
  iso: string | number,
  lng: string,
  timeZone: string | null,
) {
  return formatDate(new Date(iso), lng, {
    dateStyle: "medium",
    timeZone: timeZone ?? undefined,
  });
}

/** Formats `iso` as a day and a time in `timeZone`. */
function formatDayAndTime(iso: string, lng: string, timeZone: string | null) {
  return formatDate(new Date(iso), lng, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timeZone ?? undefined,
  });
}

/**
 * The time range of `rule` as days in `timeZone`: its first day, and its
 * last, the day before its end, which it excludes. A rule without bounds,
 * a record rule among them, holds all time.
 */
export function periodText(
  t: TFunction,
  { from, to }: BlockRule,
  lng: string,
  timeZone: string | null,
): string {
  const first = from === undefined ? undefined : formatDay(from, lng, timeZone);
  const last =
    to === undefined ? undefined : formatDay(Date.parse(to) - 1, lng, timeZone);
  if (first !== undefined && last !== undefined) {
    return t("blockRules.period.between", { from: first, to: last });
  }
  if (first !== undefined) {
    return t("blockRules.period.since", { from: first });
  }
  if (last !== undefined) {
    return t("blockRules.period.until", { to: last });
  }
  return t("blockRules.period.allTime");
}

/** What a rule matches, as a title and the lines that detail it. */
export interface RuleTarget {
  title: string;
  details: string[];
}

/**
 * What `rule` matches: a source by its display name, a type by its name, a
 * type from a source, or a record by its kind, its type or activity, the
 * value of a quantity sample in the unit of its type, its times in
 * `timeZone`, and its source.
 */
export function ruleTarget(
  t: TFunction,
  i18n: i18n,
  rule: BlockRule,
  metrics: MetricsByKey,
  timeZone: string | null,
): RuleTarget {
  const fromSource =
    rule.source === undefined
      ? []
      : [
          t("blockRules.target.fromSource", {
            source: rule.source.displayName,
          }),
        ];
  if (rule.record !== undefined) {
    return {
      title: recordTitle(t, rule.record, metrics, i18n),
      details: [
        ...recordValue(t, rule.record, metrics, i18n.language),
        recordTimes(t, rule.record, i18n.language, timeZone),
        ...fromSource,
      ],
    };
  }
  if (rule.type !== undefined) {
    return { title: typeName(rule.type, metrics, i18n), details: fromSource };
  }
  return { title: rule.source?.displayName ?? "", details: [] };
}

/**
 * What `rule` matches, in one line: a source by its display name, a type by
 * its name, a type from a source, or a record by its type or activity and
 * its start in `timeZone`.
 */
export function ruleName(
  t: TFunction,
  i18n: i18n,
  rule: BlockRule,
  metrics: MetricsByKey,
  timeZone: string | null,
): string {
  const { record, source, type } = rule;
  if (record !== undefined) {
    return t("blockRules.name.record", {
      name: recordSubject(record, metrics, i18n),
      start: formatDayAndTime(record.start, i18n.language, timeZone),
    });
  }
  if (type !== undefined && source !== undefined) {
    return t("blockRules.name.sourceAndType", {
      type: typeName(type, metrics, i18n),
      source: source.displayName,
    });
  }
  if (type !== undefined) {
    return typeName(type, metrics, i18n);
  }
  return source?.displayName ?? "";
}

/** The activity of a workout, or the type of a sample, by its name. */
function recordSubject(
  record: BlockedRecord,
  metrics: MetricsByKey,
  i18n: i18n,
) {
  return record.kind === "workout"
    ? activityName(record.activity ?? "", i18n)
    : typeName(record.type ?? "", metrics, i18n);
}

/** The kind of `record` with its type or its activity. */
function recordTitle(
  t: TFunction,
  record: BlockedRecord,
  metrics: MetricsByKey,
  i18n: i18n,
) {
  const subject = recordSubject(record, metrics, i18n);
  return record.kind === "workout"
    ? t("blockRules.target.workout", { activity: subject })
    : t("blockRules.target.sample", { type: subject });
}

/**
 * The value of a quantity sample in the canonical unit of its type, or none
 * for another record. The unit is left out for a type that `metrics` does
 * not list.
 */
function recordValue(
  t: TFunction,
  { value, type }: BlockedRecord,
  metrics: MetricsByKey,
  lng: string,
): string[] {
  if (value === undefined) {
    return [];
  }
  const formatted = formatNumber(value, lng);
  const unit = type === undefined ? undefined : metrics.get(type)?.unit;
  return [
    unit === undefined
      ? formatted
      : t("blockRules.target.value", { value: formatted, unit }),
  ];
}

/**
 * The start and the end of `record` in `timeZone`: its start alone when it
 * ends then, and the time alone of its end when it ends the day it starts.
 */
function recordTimes(
  t: TFunction,
  { start, end }: BlockedRecord,
  lng: string,
  timeZone: string | null,
) {
  const startText = formatDayAndTime(start, lng, timeZone);
  if (Date.parse(start) === Date.parse(end)) {
    return startText;
  }
  const sameDay =
    formatDay(start, lng, timeZone) === formatDay(end, lng, timeZone);
  const endText = sameDay
    ? formatDate(new Date(end), lng, {
        timeStyle: "short",
        timeZone: timeZone ?? undefined,
      })
    : formatDayAndTime(end, lng, timeZone);
  return t("blockRules.target.times", { start: startText, end: endText });
}
