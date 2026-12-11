import { getI18n } from "react-i18next";

/** Formats a number with `Intl.NumberFormat` for `lng`. */
export function formatNumber(
  value: number,
  lng: string,
  options?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(lng, options).format(value);
}

/** Formats a ratio from 0 to 1 as a percentage for `lng`, such as "42%". */
export function formatPercent(ratio: number, lng: string): string {
  return formatNumber(ratio, lng, { style: "percent" });
}

/** The units of `formatBytes` from the kilobyte, each 1,000 times the last. */
const byteUnits = [
  "kilobyte",
  "megabyte",
  "gigabyte",
  "terabyte",
  "petabyte",
] as const;

/**
 * Formats a size in bytes for `lng` in the largest decimal unit that keeps
 * the value, rounded to one decimal, at 1 or more: "219.8 MB" in English and
 * "219,8 Mo" in French. Below a kilobyte, the unit is a full word, as in
 * "512 bytes", since the short unit of English reads "512 byte".
 */
export function formatBytes(bytes: number, lng: string): string {
  let value = bytes;
  let unit: (typeof byteUnits)[number] | undefined;
  for (const larger of byteUnits) {
    if (Math.round(value * 10) / 10 < 1000) {
      break;
    }
    value /= 1000;
    unit = larger;
  }
  if (unit === undefined) {
    return formatNumber(bytes, lng, {
      style: "unit",
      unit: "byte",
      unitDisplay: "long",
    });
  }
  return formatNumber(value, lng, {
    style: "unit",
    unit,
    maximumFractionDigits: 1,
  });
}

/** Formats a date with `Intl.DateTimeFormat` for `lng`. */
export function formatDate(
  date: Date,
  lng: string,
  options?: Intl.DateTimeFormatOptions,
): string {
  return new Intl.DateTimeFormat(lng, options).format(date);
}

/**
 * Formats a duration in seconds with its two largest units, for example
 * "7h 32m" in English and "7 h 32 min" in French. Units come from translation
 * keys rather than `Intl.DurationFormat` so the output is the same in every
 * browser. Zero units are left out, and seconds are dropped once there are hours.
 */
export function formatDuration(seconds: number, lng: string): string {
  const t = getI18n().getFixedT(lng);
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;

  if (h > 0) {
    return m > 0 ? t("duration.hm", { h, m }) : t("duration.h", { h });
  }
  if (m > 0) {
    return s > 0 ? t("duration.ms", { m, s }) : t("duration.m", { m });
  }
  return t("duration.s", { s });
}

/**
 * Formats `items` as a list that ends with "and" for `lng`, such as "A, B,
 * and C" in English and "A, B et C" in French.
 */
export function formatList(items: string[], lng: string): string {
  return new Intl.ListFormat(lng, {
    style: "long",
    type: "conjunction",
  }).format(items);
}
