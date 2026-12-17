import type { Metric } from "@/api/generated";
import type { ResolvedUnits } from "@/units/resolve";

/**
 * A unit that a value shows in, other than a canonical unit: a unit of the
 * user, km/h and mph for speeds, min/km and min/mi for paces, or the display
 * unit of a mass. A value in `st` is in stones and one in `ftin` in feet,
 * which the formatter writes with their pounds and inches.
 */
export type DisplayUnit =
  | "kg"
  | "lb"
  | "st"
  | "km"
  | "mi"
  | "cm"
  | "ftin"
  | "in"
  | "kcal"
  | "kJ"
  | "degC"
  | "degF"
  | "m"
  | "ft"
  | "km/h"
  | "mph"
  | PaceUnit
  | "g"
  | "mg"
  | "mcg";

/** A unit of paces, in minutes per km or per mile. */
export type PaceUnit = "min/km" | "min/mi";

/** A unit written as two: stones and pounds, or feet and inches. */
export type CompoundUnit = "st" | "ftin";

/** The pounds of a stone and the inches of a foot. */
export const compoundParts: Record<CompoundUnit, number> = {
  st: 14,
  ftin: 12,
};

/**
 * How the values of a type, or of a field of a workout, show in the units of
 * the user: the unit, and the conversions from and to the canonical unit.
 */
export interface Conversion {
  /**
   * The unit that the values show in: a display unit, or the canonical unit
   * of a type without a dimension, such as `count/min` or `mmHg`.
   */
  readonly unit: DisplayUnit | (string & {});
  /** A value in the canonical unit, in the unit shown. */
  toDisplay(value: number): number;
  /**
   * A difference of two values in the canonical unit, in the unit shown:
   * without the offset of the scale, so that +1 degC is +1.8 degF.
   */
  toDisplayDifference(difference: number): number;
  /** A value typed in the unit shown, in the canonical unit. */
  fromDisplay(value: number): number;
}

/**
 * A conversion where `display` of the unit shown is `canonical` of the
 * canonical unit, past an offset of the scale: 1 lb is 0.45359237 kg, and
 * 9 degF are 5 degC above 32 degF.
 */
function linear(
  unit: DisplayUnit | (string & {}),
  display: number,
  canonical: number,
  offset = 0,
): Conversion {
  return {
    unit,
    toDisplay: (value) => (value * display) / canonical + offset,
    toDisplayDifference: (difference) => (difference * display) / canonical,
    fromDisplay: (value) => ((value - offset) * canonical) / display,
  };
}

/** The conversion of a value that shows in its canonical unit. */
function identity(unit: DisplayUnit | (string & {})): Conversion {
  return linear(unit, 1, 1);
}

// The exact factors of the international yard and pound, the thermochemical
// calorie of HealthKit and the miles per hour.
const kgPerLb = 0.45359237;
const mPerMi = 1_609.344;
const mPerFt = 0.3048;
const mPerIn = 0.0254;
const kJPerKcal = 4.184;
const mpsPerMph = 0.44704;

/** The weights, in kg. */
const weight: Record<ResolvedUnits["weight"], Conversion> = {
  kg: identity("kg"),
  lb: linear("lb", 1, kgPerLb),
  st: linear("st", 1, kgPerLb * compoundParts.st),
};

/** The distances, in m. */
const distance: Record<ResolvedUnits["distance"], Conversion> = {
  km: linear("km", 1, 1_000),
  mi: linear("mi", 1, mPerMi),
};

/** Heights and short lengths in cm, from m. */
const centimeters = linear("cm", 100, 1);

/** The heights of a person, in m. */
const height: Record<ResolvedUnits["height"], Conversion> = {
  cm: centimeters,
  ftin: linear("ftin", 1, mPerFt),
};

/** The short lengths, in m, by the Height unit. */
const length: Record<ResolvedUnits["height"], Conversion> = {
  cm: centimeters,
  ftin: linear("in", 1, mPerIn),
};

/** The energies, in kcal. */
const energy: Record<ResolvedUnits["energy"], Conversion> = {
  kcal: identity("kcal"),
  kJ: linear("kJ", kJPerKcal, 1),
};

/** The temperatures, in degC. */
const temperature: Record<ResolvedUnits["temperature"], Conversion> = {
  degC: identity("degC"),
  degF: linear("degF", 9, 5, 32),
};

/** The elevations and depths, in m. */
const elevation: Record<ResolvedUnits["elevation"], Conversion> = {
  m: identity("m"),
  ft: linear("ft", 1, mPerFt),
};

/** The speeds, in m/s, by the Distance unit. */
const speed: Record<ResolvedUnits["distance"], Conversion> = {
  km: linear("km/h", 3_600, 1_000),
  mi: linear("mph", 1, mpsPerMph),
};

/** The paces, in s/m, by the Distance unit: minutes per km or per mile. */
const pace: Record<ResolvedUnits["distance"], Conversion> = {
  km: linear("min/km", 1_000, 60),
  mi: linear("min/mi", mPerMi, 60),
};

/** The masses of nutrients, in kg, by the display unit of their type. */
const mass: Record<NonNullable<Metric["displayUnit"]>, Conversion> = {
  g: linear("g", 1_000, 1),
  mg: linear("mg", 1_000_000, 1),
  mcg: linear("mcg", 1_000_000_000, 1),
};

/**
 * How the values of a metric type show in `units`, from the dimension of the
 * type (FR-2 of docs/features/user-preferences-and-profile.md): a type without a dimension,
 * uncurated types included, keeps its canonical unit, and a `mass` shows in
 * the display unit of its type whatever the units of the user.
 */
export function metricConversion(
  type: Pick<Metric, "unit" | "dimension" | "displayUnit">,
  units: ResolvedUnits,
): Conversion {
  switch (type.dimension) {
    case "weight":
      return weight[units.weight];
    case "distance":
      return distance[units.distance];
    case "height":
      return height[units.height];
    case "length":
      return length[units.height];
    case "energy":
      return energy[units.energy];
    case "temperature":
      return temperature[units.temperature];
    case "elevation":
      return elevation[units.elevation];
    case "speed":
      return speed[units.distance];
    case "mass":
      return type.displayUnit === undefined
        ? identity(type.unit)
        : mass[type.displayUnit];
    default:
      // No dimension, or one that a newer server sends and this client does
      // not know: the canonical unit, which is right whatever the units.
      return identity(type.unit);
  }
}

/**
 * A field of a workout with a unit: its distance in m, its elevation gain
 * and loss in m, its energy in kcal, a speed in m/s, and a pace in s/m, the
 * seconds a meter takes.
 */
export type WorkoutField =
  "distance" | "elevationGain" | "elevationLoss" | "energy" | "speed" | "pace";

/**
 * How a field of a workout shows in `units`: the distance, the elevation and
 * the energy follow their dimensions, and a speed and a pace follow the
 * Distance unit, in km/h or mph and min/km or min/mi.
 */
export function workoutConversion(
  field: WorkoutField,
  units: ResolvedUnits,
): Conversion {
  switch (field) {
    case "distance":
      return distance[units.distance];
    case "elevationGain":
    case "elevationLoss":
      return elevation[units.elevation];
    case "energy":
      return energy[units.energy];
    case "speed":
      return speed[units.distance];
    case "pace":
      return pace[units.distance];
  }
}

/**
 * The value in stones or feet, the unit of the values of `unit`, of a value
 * typed as two parts: 5 ft and 8 in give 5.667 ft, which `fromDisplay` of the
 * conversion turns into meters.
 */
export function joinCompound(
  unit: CompoundUnit,
  whole: number,
  rest: number,
): number {
  return whole + rest / compoundParts[unit];
}
