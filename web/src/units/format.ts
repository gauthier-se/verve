import type { TFunction } from "i18next";
import { getI18n } from "react-i18next";

import { formatDuration, formatNumber } from "@/i18n/format";
import { type CompoundUnit, compoundParts } from "@/units/convert";

/**
 * The most decimals that a value shows with, by its unit, trailing zeros
 * left out. A compound unit has the decimals of its smaller part, the pounds
 * of `st` and the inches of `ftin`. A unit that the table does not hold,
 * such as the one of an uncurated type, shows one decimal.
 */
const decimals: Readonly<Record<string, number>> = {
  kg: 1,
  lb: 1,
  st: 1,
  km: 2,
  mi: 2,
  cm: 1,
  ftin: 0,
  in: 1,
  kcal: 0,
  kJ: 0,
  degC: 1,
  degF: 1,
  m: 0,
  ft: 0,
  "km/h": 1,
  mph: 1,
  g: 1,
  mg: 1,
  mcg: 1,
  count: 0,
  "count/min": 0,
  ms: 0,
  mmHg: 0,
  dBASPL: 0,
  W: 0,
  L: 2,
  fraction: 1,
};

/** The decimals of a unit that the table does not hold. */
const otherDecimals = 1;

/** A function that writes a value with its unit. */
export type Formatter = (value: number) => string;

/**
 * The formatter of values in `unit`, already converted, for the language
 * `lng`: the number in the number format of the language, with the decimals
 * of its unit, then the unit symbol of the translations, such as "72.4 kg"
 * or "2,150 kcal" in English, and "72,4 kg" in French. A value in `st` or
 * `ftin` shows as two parts, "11 st 5.6 lb" and "5 ft 8 in", leaving out a
 * part of zero. A pace shows as minutes and seconds, "5:32 /km". The
 * canonical units of the types without a dimension show as they are, but
 * `count`, which shows the number alone, `fraction`, which shows as a
 * percentage, and `s`, which shows as a duration.
 */
export function unitFormatter(unit: string, lng: string): Formatter {
  const t = getI18n().getFixedT(lng);
  const places = decimals[unit] ?? otherDecimals;
  const number = (value: number) =>
    formatNumber(value, lng, {
      maximumFractionDigits: places,
      // Leaves out the sign of a difference that rounds to zero.
      signDisplay: "negative",
    });

  switch (unit) {
    case "kg":
      return (value) => t("units.kg", { value: number(value) });
    case "lb":
      return (value) => t("units.lb", { value: number(value) });
    case "st":
    case "ftin":
      return (value) => compound(t, unit, places, number, value);
    case "km":
      return (value) => t("units.km", { value: number(value) });
    case "mi":
      return (value) => t("units.mi", { value: number(value) });
    case "cm":
      return (value) => t("units.cm", { value: number(value) });
    case "in":
      return (value) => t("units.in", { value: number(value) });
    case "kcal":
      return (value) => t("units.kcal", { value: number(value) });
    case "kJ":
      return (value) => t("units.kJ", { value: number(value) });
    case "degC":
      return (value) => t("units.degC", { value: number(value) });
    case "degF":
      return (value) => t("units.degF", { value: number(value) });
    case "m":
      return (value) => t("units.m", { value: number(value) });
    case "ft":
      return (value) => t("units.ft", { value: number(value) });
    case "km/h":
      return (value) => t("units.kmh", { value: number(value) });
    case "mph":
      return (value) => t("units.mph", { value: number(value) });
    case "min/km":
      return (value) => t("units.minPerKm", clock(value, lng));
    case "min/mi":
      return (value) => t("units.minPerMi", clock(value, lng));
    case "g":
      return (value) => t("units.g", { value: number(value) });
    case "mg":
      return (value) => t("units.mg", { value: number(value) });
    case "mcg":
      return (value) => t("units.mcg", { value: number(value) });
    case "count":
      return number;
    case "fraction":
      return (value) =>
        formatNumber(value, lng, {
          style: "percent",
          maximumFractionDigits: places,
          signDisplay: "negative",
        });
    case "s":
      return (value) => formatDuration(value, lng);
    default:
      return (value) => t("units.other", { value: number(value), unit });
  }
}

/**
 * A value in stones or feet as its whole stones or feet and the rest in
 * pounds or inches, the rest rounded to `places` decimals: a rest that rounds
 * to a whole stone or foot carries over, so that 5.999 ft reads "6 ft"
 * rather than "5 ft 12 in". A part of zero is left out, and zero reads in
 * the smaller unit, as `formatDuration` does. A negative value takes its
 * sign on the first part.
 */
function compound(
  t: TFunction,
  unit: CompoundUnit,
  places: number,
  number: Formatter,
  value: number,
): string {
  const parts = compoundParts[unit];
  const factor = 10 ** places;
  const sign = value < 0 ? -1 : 1;
  const size = Math.abs(value);
  let whole = Math.floor(size);
  let rest = Math.round((size - whole) * parts * factor) / factor;
  if (rest >= parts) {
    whole += 1;
    rest = 0;
  }

  if (unit === "st") {
    if (whole === 0) {
      return t("units.lb", { value: number(sign * rest) });
    }
    return rest === 0
      ? t("units.st", { value: number(sign * whole) })
      : t("units.stLb", { st: number(sign * whole), lb: number(rest) });
  }
  if (whole === 0) {
    return t("units.in", { value: number(sign * rest) });
  }
  return rest === 0
    ? t("units.ft", { value: number(sign * whole) })
    : t("units.ftIn", { ft: number(sign * whole), in: number(rest) });
}

/**
 * The minutes and the seconds, on two digits, of a pace in minutes, rounded
 * to the second, for the translations of the paces.
 */
function clock(minutes: number, lng: string) {
  const seconds = Math.max(0, Math.round(minutes * 60));
  return {
    m: formatNumber(Math.floor(seconds / 60), lng),
    s: formatNumber(seconds % 60, lng, { minimumIntegerDigits: 2 }),
  };
}
