import type { Metric } from "@/api/generated";
import { metricConversion } from "@/units/convert";
import { unitFormatter } from "@/units/format";
import type { ResolvedUnits } from "@/units/resolve";

/** A dimension of the units of the preferences, such as `weight`. */
export type UnitDimension = keyof ResolvedUnits;

/**
 * The sample of each dimension that the preview of the units shows, as a
 * type of that dimension stores it, in its canonical unit: a body mass of
 * 72.4 kg, a walk of 5 km, a height of 1.75 m, an energy of 2,150 kcal, a
 * body temperature of 36.8 degC and an elevation of 350 m.
 */
const samples: Record<
  UnitDimension,
  { value: number } & Pick<Metric, "unit" | "dimension">
> = {
  weight: { value: 72.4, unit: "kg", dimension: "weight" },
  distance: { value: 5_000, unit: "m", dimension: "distance" },
  height: { value: 1.75, unit: "m", dimension: "height" },
  energy: { value: 2_150, unit: "kcal", dimension: "energy" },
  temperature: { value: 36.8, unit: "degC", dimension: "temperature" },
  elevation: { value: 350, unit: "m", dimension: "elevation" },
};

/**
 * The sample of `dimension` as it shows in `units` in the language `lng`,
 * such as "72.4 kg" or "11 st 5.6 lb" for the weight, and "2,150 kcal" or
 * "8,996 kJ" for the energy: the preview of a unit before it is saved.
 */
export function previewUnit(
  dimension: UnitDimension,
  units: ResolvedUnits,
  lng: string,
): string {
  const { value, ...type } = samples[dimension];
  const conversion = metricConversion(type, units);
  return unitFormatter(conversion.unit, lng)(conversion.toDisplay(value));
}
