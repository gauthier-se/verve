import { getI18n } from "react-i18next";

import type Resources from "@/i18n/resources";
import { formatDuration, formatNumber } from "@/i18n/format";
import {
  type CompoundUnit,
  compoundParts,
  type DisplayUnit,
  type PaceUnit,
} from "@/units/convert";

/** A function that writes a value with its unit. */
export type Formatter = (value: number) => string;

/** The key of a unit symbol in the `units` translations of `common`. */
type SymbolKey = keyof Resources["common"]["units"];

/** The symbols that write a value alone, as `{{value}}`. */
type ValueSymbol = Exclude<
  SymbolKey,
  "stLb" | "ftIn" | "minPerKm" | "minPerMi" | "other"
>;

/**
 * The units of the user that show as a number and a symbol: the symbol, and
 * the most decimals of the number, trailing zeros left out.
 */
const symbols: Record<
  Exclude<DisplayUnit, CompoundUnit | PaceUnit>,
  { symbol: ValueSymbol; decimals: number }
> = {
  kg: { symbol: "kg", decimals: 1 },
  lb: { symbol: "lb", decimals: 1 },
  km: { symbol: "km", decimals: 2 },
  mi: { symbol: "mi", decimals: 2 },
  cm: { symbol: "cm", decimals: 1 },
  in: { symbol: "in", decimals: 1 },
  kcal: { symbol: "kcal", decimals: 0 },
  kJ: { symbol: "kJ", decimals: 0 },
  degC: { symbol: "degC", decimals: 1 },
  degF: { symbol: "degF", decimals: 1 },
  m: { symbol: "m", decimals: 0 },
  ft: { symbol: "ft", decimals: 0 },
  "km/h": { symbol: "kmh", decimals: 1 },
  mph: { symbol: "mph", decimals: 1 },
  g: { symbol: "g", decimals: 1 },
  mg: { symbol: "mg", decimals: 1 },
  mcg: { symbol: "mcg", decimals: 1 },
};

/**
 * The units written as two parts: the symbols of the larger part alone, of
 * the smaller part alone and of both, and the decimals of the smaller part.
 */
const compounds: Record<
  CompoundUnit,
  {
    whole: ValueSymbol;
    rest: ValueSymbol;
    both: "stLb" | "ftIn";
    decimals: number;
  }
> = {
  st: { whole: "st", rest: "lb", both: "stLb", decimals: 1 },
  ftin: { whole: "ft", rest: "in", both: "ftIn", decimals: 0 },
};

/** The symbols of the paces, which show as minutes and seconds. */
const paces: Record<PaceUnit, "minPerKm" | "minPerMi"> = {
  "min/km": "minPerKm",
  "min/mi": "minPerMi",
};

/**
 * The decimals of the canonical units of the types without a dimension. A
 * unit that no table holds, such as the one of an uncurated type, shows one.
 */
const canonicalDecimals: Readonly<Record<string, number>> = {
  count: 0,
  "count/min": 0,
  ms: 0,
  mmHg: 0,
  dBASPL: 0,
  W: 0,
  L: 2,
  fraction: 1,
};

/** Whether `key` names an entry of `table`. */
function isKeyOf<K extends string>(
  table: Record<K, unknown>,
  key: string,
): key is K {
  return Object.hasOwn(table, key);
}

/**
 * How a sign shows, as `Intl.NumberFormat` names it: a value shows its minus
 * sign, and a difference also its plus sign. Neither shows a sign once it
 * rounds to zero.
 */
type SignDisplay = "negative" | "exceptZero";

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
  return formatter(unit, lng, "negative");
}

/**
 * The formatter of differences in `unit`, already converted with
 * `toDisplayDifference`: as `unitFormatter` writes them, with a plus sign
 * when they are positive, such as "+1.8 °F" or "-0.9 °F", and without a sign
 * when they round to zero.
 */
export function differenceFormatter(unit: string, lng: string): Formatter {
  return formatter(unit, lng, "exceptZero");
}

function formatter(unit: string, lng: string, sign: SignDisplay): Formatter {
  const t = getI18n().getFixedT(lng);
  const numberWith =
    (decimals: number, signDisplay: SignDisplay = sign): Formatter =>
    (value) =>
      formatNumber(value, lng, {
        maximumFractionDigits: decimals,
        signDisplay,
      });

  if (isKeyOf(symbols, unit)) {
    const { symbol, decimals } = symbols[unit];
    const number = numberWith(decimals);
    return (value) => t(`units.${symbol}`, { value: number(value) });
  }

  if (isKeyOf(compounds, unit)) {
    const { whole: wholeSymbol, rest: restSymbol, both } = compounds[unit];
    const { decimals } = compounds[unit];
    // The first part shown carries the sign, the rest is never negative.
    const first = numberWith(decimals);
    const rest = numberWith(decimals, "negative");
    return (value) => {
      const parts = splitCompound(unit, value);
      const direction = value < 0 ? -1 : 1;
      if (parts.whole === 0) {
        return t(`units.${restSymbol}`, {
          value: first(direction * parts.rest),
        });
      }
      if (parts.rest === 0) {
        return t(`units.${wholeSymbol}`, {
          value: first(direction * parts.whole),
        });
      }
      return t(`units.${both}`, {
        whole: first(direction * parts.whole),
        rest: rest(parts.rest),
      });
    };
  }

  if (isKeyOf(paces, unit)) {
    const symbol = paces[unit];
    return (value) => {
      const seconds = Math.round(Math.abs(value) * 60);
      return t(`units.${symbol}`, {
        m:
          signOf(value, seconds, sign) +
          formatNumber(Math.floor(seconds / 60), lng),
        s: formatNumber(seconds % 60, lng, { minimumIntegerDigits: 2 }),
      });
    };
  }

  const decimals = canonicalDecimals[unit] ?? 1;
  switch (unit) {
    case "count":
      return numberWith(decimals);
    case "fraction":
      return (value) =>
        formatNumber(value, lng, {
          style: "percent",
          maximumFractionDigits: decimals,
          signDisplay: sign,
        });
    case "s":
      return (value) => {
        const seconds = Math.floor(Math.abs(value));
        return signOf(value, seconds, sign) + formatDuration(seconds, lng);
      };
    default: {
      const number = numberWith(decimals);
      return (value) => t("units.other", { value: number(value), unit });
    }
  }
}

/**
 * The sign of `value` in `sign` mode, for a value whose magnitude shows as
 * `shown`: none once it shows as zero, as `Intl.NumberFormat` does.
 */
function signOf(value: number, shown: number, sign: SignDisplay): string {
  if (shown === 0) {
    return "";
  }
  if (value < 0) {
    return "-";
  }
  return sign === "exceptZero" ? "+" : "";
}

/**
 * The magnitude of a value in stones or feet as its whole stones or feet and
 * the rest in pounds or inches, rounded to the decimals that the formatter
 * shows, as a form shows them in its two fields: a rest that rounds to a
 * whole stone or foot carries over, so that 5.999 ft gives 6 ft and 0 in
 * rather than 5 ft and 12 in.
 */
export function splitCompound(
  unit: CompoundUnit,
  value: number,
): { whole: number; rest: number } {
  const parts = compoundParts[unit];
  const factor = 10 ** compounds[unit].decimals;
  const size = Math.abs(value);
  const whole = Math.floor(size);
  const rest = Math.round((size - whole) * parts * factor) / factor;
  return rest >= parts ? { whole: whole + 1, rest: 0 } : { whole, rest };
}
