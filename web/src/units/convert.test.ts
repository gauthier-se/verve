import { describe, expect, it } from "vitest";

import type { Metric } from "@/api/generated";
import {
  joinCompound,
  metricConversion,
  workoutConversion,
  type WorkoutField,
} from "@/units/convert";
import type { ResolvedUnits } from "@/units/resolve";

/** The units of the metric system, without overrides. */
const metric: ResolvedUnits = {
  weight: "kg",
  distance: "km",
  height: "cm",
  energy: "kcal",
  temperature: "degC",
  elevation: "m",
};

/** The units of the imperial system, without overrides. */
const imperial: ResolvedUnits = {
  weight: "lb",
  distance: "mi",
  height: "ftin",
  energy: "kcal",
  temperature: "degF",
  elevation: "ft",
};

type MetricUnit = Pick<Metric, "unit" | "dimension" | "displayUnit">;

const bodyMass: MetricUnit = { unit: "kg", dimension: "weight" };
const distanceWalkingRunning: MetricUnit = { unit: "m", dimension: "distance" };
const height: MetricUnit = { unit: "m", dimension: "height" };
const waistCircumference: MetricUnit = { unit: "m", dimension: "length" };
const activeEnergy: MetricUnit = { unit: "kcal", dimension: "energy" };
const bodyTemperature: MetricUnit = { unit: "degC", dimension: "temperature" };
const underwaterDepth: MetricUnit = { unit: "m", dimension: "elevation" };
const walkingSpeed: MetricUnit = { unit: "m/s", dimension: "speed" };
const protein: MetricUnit = { unit: "kg", dimension: "mass", displayUnit: "g" };
const iron: MetricUnit = { unit: "kg", dimension: "mass", displayUnit: "mg" };
const vitaminD: MetricUnit = {
  unit: "kg",
  dimension: "mass",
  displayUnit: "mcg",
};
const heartRate: MetricUnit = { unit: "count/min" };
const uncuratedPressure: MetricUnit = { unit: "mmHg" };

/** Digits that a conversion must match: far below any decimal shown. */
const exact = 9;

describe("metricConversion", () => {
  it.each([
    // weight
    {
      name: "body mass",
      type: bodyMass,
      units: metric,
      canonical: 72.4,
      unit: "kg",
      display: 72.4,
    },
    {
      name: "body mass",
      type: bodyMass,
      units: imperial,
      canonical: 0.45359237,
      unit: "lb",
      display: 1,
    },
    {
      name: "body mass",
      type: bodyMass,
      units: imperial,
      canonical: 72.4,
      unit: "lb",
      display: 159.61467782185136,
    },
    {
      name: "body mass",
      type: bodyMass,
      units: { ...metric, weight: "st" },
      canonical: 6.35029318,
      unit: "st",
      display: 1,
    },
    {
      name: "body mass",
      type: bodyMass,
      units: { ...metric, weight: "st" },
      canonical: 72.4,
      unit: "st",
      display: 11.401048415846526,
    },
    // distance
    {
      name: "distance",
      type: distanceWalkingRunning,
      units: metric,
      canonical: 5000,
      unit: "km",
      display: 5,
    },
    {
      name: "distance",
      type: distanceWalkingRunning,
      units: imperial,
      canonical: 1609.344,
      unit: "mi",
      display: 1,
    },
    // height
    {
      name: "height",
      type: height,
      units: metric,
      canonical: 1.73,
      unit: "cm",
      display: 173,
    },
    {
      name: "height",
      type: height,
      units: imperial,
      canonical: 0.3048,
      unit: "ftin",
      display: 1,
    },
    {
      name: "height",
      type: height,
      units: imperial,
      canonical: 1.73,
      unit: "ftin",
      display: 5.675853018372703,
    },
    // length: cm, or in when the Height unit is ft and in
    {
      name: "waist circumference",
      type: waistCircumference,
      units: metric,
      canonical: 0.825,
      unit: "cm",
      display: 82.5,
    },
    {
      name: "waist circumference",
      type: waistCircumference,
      units: imperial,
      canonical: 0.0254,
      unit: "in",
      display: 1,
    },
    {
      name: "waist circumference",
      type: waistCircumference,
      units: { ...imperial, height: "cm" },
      canonical: 0.825,
      unit: "cm",
      display: 82.5,
    },
    {
      name: "waist circumference",
      type: waistCircumference,
      units: { ...metric, height: "ftin" },
      canonical: 0.0254,
      unit: "in",
      display: 1,
    },
    // energy
    {
      name: "active energy",
      type: activeEnergy,
      units: metric,
      canonical: 2150,
      unit: "kcal",
      display: 2150,
    },
    {
      name: "active energy",
      type: activeEnergy,
      units: imperial,
      canonical: 2150,
      unit: "kcal",
      display: 2150,
    },
    {
      name: "active energy",
      type: activeEnergy,
      units: { ...metric, energy: "kJ" },
      canonical: 1,
      unit: "kJ",
      display: 4.184,
    },
    // temperature
    {
      name: "body temperature",
      type: bodyTemperature,
      units: metric,
      canonical: 37,
      unit: "degC",
      display: 37,
    },
    {
      name: "body temperature",
      type: bodyTemperature,
      units: imperial,
      canonical: 37,
      unit: "degF",
      display: 98.6,
    },
    {
      name: "body temperature",
      type: bodyTemperature,
      units: imperial,
      canonical: 0,
      unit: "degF",
      display: 32,
    },
    {
      name: "body temperature",
      type: bodyTemperature,
      units: imperial,
      canonical: 100,
      unit: "degF",
      display: 212,
    },
    {
      name: "body temperature",
      type: bodyTemperature,
      units: imperial,
      canonical: -40,
      unit: "degF",
      display: -40,
    },
    // elevation
    {
      name: "underwater depth",
      type: underwaterDepth,
      units: metric,
      canonical: 12,
      unit: "m",
      display: 12,
    },
    {
      name: "underwater depth",
      type: underwaterDepth,
      units: imperial,
      canonical: 0.3048,
      unit: "ft",
      display: 1,
    },
    // speed: km/h, or mph when the Distance unit is mi
    {
      name: "walking speed",
      type: walkingSpeed,
      units: metric,
      canonical: 1,
      unit: "km/h",
      display: 3.6,
    },
    {
      name: "walking speed",
      type: walkingSpeed,
      units: imperial,
      canonical: 0.44704,
      unit: "mph",
      display: 1,
    },
    {
      name: "walking speed",
      type: walkingSpeed,
      units: { ...imperial, distance: "km" },
      canonical: 1,
      unit: "km/h",
      display: 3.6,
    },
    {
      name: "walking speed",
      type: walkingSpeed,
      units: { ...metric, distance: "mi" },
      canonical: 0.44704,
      unit: "mph",
      display: 1,
    },
    // mass: the display unit of the type, whatever the units of the user
    {
      name: "protein",
      type: protein,
      units: metric,
      canonical: 0.085,
      unit: "g",
      display: 85,
    },
    {
      name: "protein",
      type: protein,
      units: imperial,
      canonical: 0.085,
      unit: "g",
      display: 85,
    },
    {
      name: "iron",
      type: iron,
      units: imperial,
      canonical: 0.000008,
      unit: "mg",
      display: 8,
    },
    {
      name: "vitamin D",
      type: vitaminD,
      units: imperial,
      canonical: 0.000000015,
      unit: "mcg",
      display: 15,
    },
    // without a dimension: the canonical unit
    {
      name: "heart rate",
      type: heartRate,
      units: imperial,
      canonical: 72,
      unit: "count/min",
      display: 72,
    },
    {
      name: "an uncurated type",
      type: uncuratedPressure,
      units: imperial,
      canonical: 120,
      unit: "mmHg",
      display: 120,
    },
  ] as const)(
    "given $canonical in the canonical unit of $name and the units $units, when it converts, then it shows $display in $unit",
    ({ type, units, canonical, unit, display }) => {
      const conversion = metricConversion(type, units);

      expect(conversion.unit).toBe(unit);
      expect(conversion.toDisplay(canonical)).toBeCloseTo(display, exact);
    },
  );

  it("given a mass type without a display unit, when it converts, then it keeps its canonical unit", () => {
    const conversion = metricConversion(
      { unit: "kg", dimension: "mass" },
      imperial,
    );

    expect(conversion.unit).toBe("kg");
    expect(conversion.toDisplay(0.085)).toBe(0.085);
  });

  it.each([
    { units: metric, difference: 1, expected: 1 },
    { units: imperial, difference: 1, expected: 1.8 },
    { units: imperial, difference: -0.5, expected: -0.9 },
    { units: imperial, difference: 0, expected: 0 },
  ])(
    "given a temperature difference of $difference degC, when it converts in $units.temperature, then it gives $expected without the offset of the scale",
    ({ units, difference, expected }) => {
      const conversion = metricConversion(bodyTemperature, units);

      expect(conversion.toDisplayDifference(difference)).toBeCloseTo(
        expected,
        exact,
      );
    },
  );

  it("given a weight difference, when it converts in lb, then it scales as a weight does", () => {
    expect(
      metricConversion(bodyMass, imperial).toDisplayDifference(0.45359237),
    ).toBeCloseTo(1, exact);
  });
});

describe("workoutConversion", () => {
  it.each([
    {
      field: "distance",
      units: metric,
      canonical: 10_000,
      unit: "km",
      display: 10,
    },
    {
      field: "distance",
      units: imperial,
      canonical: 1609.344,
      unit: "mi",
      display: 1,
    },
    {
      field: "elevationGain",
      units: metric,
      canonical: 250,
      unit: "m",
      display: 250,
    },
    {
      field: "elevationGain",
      units: imperial,
      canonical: 0.3048,
      unit: "ft",
      display: 1,
    },
    {
      field: "elevationLoss",
      units: metric,
      canonical: 250,
      unit: "m",
      display: 250,
    },
    {
      field: "elevationLoss",
      units: imperial,
      canonical: 0.3048,
      unit: "ft",
      display: 1,
    },
    {
      field: "energy",
      units: metric,
      canonical: 650,
      unit: "kcal",
      display: 650,
    },
    {
      field: "energy",
      units: { ...metric, energy: "kJ" },
      canonical: 650,
      unit: "kJ",
      display: 2719.6,
    },
    { field: "speed", units: metric, canonical: 10, unit: "km/h", display: 36 },
    {
      field: "speed",
      units: imperial,
      canonical: 0.44704,
      unit: "mph",
      display: 1,
    },
    // A pace is in s/m: 332 s per km is 5 min 32 s per km.
    {
      field: "pace",
      units: metric,
      canonical: 0.332,
      unit: "min/km",
      display: 5.533333333333333,
    },
    {
      field: "pace",
      units: imperial,
      canonical: 1,
      unit: "min/mi",
      display: 26.8224,
    },
    {
      field: "pace",
      units: { ...metric, distance: "mi" },
      canonical: 1,
      unit: "min/mi",
      display: 26.8224,
    },
  ] as const satisfies readonly {
    field: WorkoutField;
    units: ResolvedUnits;
    canonical: number;
    unit: string;
    display: number;
  }[])(
    "given the workout field $field of $canonical and the units $units, when it converts, then it shows $display in $unit",
    ({ field, units, canonical, unit, display }) => {
      const conversion = workoutConversion(field, units);

      expect(conversion.unit).toBe(unit);
      expect(conversion.toDisplay(canonical)).toBeCloseTo(display, exact);
    },
  );
});

describe("fromDisplay", () => {
  it.each([
    {
      name: "body mass",
      conversion: metricConversion(bodyMass, imperial),
      typed: 1,
      canonical: 0.45359237,
    },
    {
      name: "body mass",
      conversion: metricConversion(bodyMass, { ...metric, weight: "st" }),
      typed: 1,
      canonical: 6.35029318,
    },
    {
      name: "distance",
      conversion: metricConversion(distanceWalkingRunning, imperial),
      typed: 1,
      canonical: 1609.344,
    },
    {
      name: "height",
      conversion: metricConversion(height, metric),
      typed: 173,
      canonical: 1.73,
    },
    {
      name: "waist circumference",
      conversion: metricConversion(waistCircumference, imperial),
      typed: 1,
      canonical: 0.0254,
    },
    {
      name: "active energy",
      conversion: metricConversion(activeEnergy, { ...metric, energy: "kJ" }),
      typed: 4.184,
      canonical: 1,
    },
    {
      name: "body temperature",
      conversion: metricConversion(bodyTemperature, imperial),
      typed: 98.6,
      canonical: 37,
    },
    {
      name: "underwater depth",
      conversion: metricConversion(underwaterDepth, imperial),
      typed: 1,
      canonical: 0.3048,
    },
    {
      name: "walking speed",
      conversion: metricConversion(walkingSpeed, imperial),
      typed: 1,
      canonical: 0.44704,
    },
    {
      name: "walking speed",
      conversion: metricConversion(walkingSpeed, metric),
      typed: 3.6,
      canonical: 1,
    },
    {
      name: "protein",
      conversion: metricConversion(protein, imperial),
      typed: 85,
      canonical: 0.085,
    },
    {
      name: "heart rate",
      conversion: metricConversion(heartRate, imperial),
      typed: 72,
      canonical: 72,
    },
    {
      name: "pace",
      conversion: workoutConversion("pace", metric),
      typed: 5.5,
      canonical: 0.33,
    },
  ])(
    "given $typed typed in the unit of $name, when it converts back, then it gives $canonical in the canonical unit",
    ({ conversion, typed, canonical }) => {
      expect(conversion.fromDisplay(typed)).toBeCloseTo(canonical, exact);
    },
  );

  it.each([
    { feet: 5, inches: 8, canonical: 1.7272 },
    { feet: 6, inches: 0, canonical: 1.8288 },
    { feet: 0, inches: 1, canonical: 0.0254 },
    { feet: 5, inches: 8.5, canonical: 1.7399 },
  ])(
    "given $feet ft and $inches in typed for a height, when it converts back, then it gives $canonical m",
    ({ feet, inches, canonical }) => {
      const conversion = metricConversion(height, imperial);

      expect(
        conversion.fromDisplay(joinCompound("ftin", feet, inches)),
      ).toBeCloseTo(canonical, exact);
    },
  );

  it("given 11 st and 5.6 lb typed for a weight, when it converts back, then it gives the kg of 159.6 lb", () => {
    const conversion = metricConversion(bodyMass, { ...metric, weight: "st" });

    expect(conversion.fromDisplay(joinCompound("st", 11, 5.6))).toBeCloseTo(
      159.6 * 0.45359237,
      exact,
    );
  });

  it.each([
    {
      name: "body mass in lb",
      conversion: metricConversion(bodyMass, imperial),
      typed: 159.6,
    },
    {
      name: "body mass in st",
      conversion: metricConversion(bodyMass, { ...metric, weight: "st" }),
      typed: 11.4,
    },
    {
      name: "distance in mi",
      conversion: metricConversion(distanceWalkingRunning, imperial),
      typed: 3.11,
    },
    {
      name: "height in cm",
      conversion: metricConversion(height, metric),
      typed: 173,
    },
    {
      name: "height in ft and in",
      conversion: metricConversion(height, imperial),
      typed: joinCompound("ftin", 5, 8),
    },
    {
      name: "waist circumference in in",
      conversion: metricConversion(waistCircumference, imperial),
      typed: 32.5,
    },
    {
      name: "active energy in kJ",
      conversion: metricConversion(activeEnergy, { ...metric, energy: "kJ" }),
      typed: 9000,
    },
    {
      name: "body temperature in degF",
      conversion: metricConversion(bodyTemperature, imperial),
      typed: 98.6,
    },
    {
      name: "underwater depth in ft",
      conversion: metricConversion(underwaterDepth, imperial),
      typed: 33,
    },
    {
      name: "walking speed in mph",
      conversion: metricConversion(walkingSpeed, imperial),
      typed: 3.1,
    },
    {
      name: "walking speed in km/h",
      conversion: metricConversion(walkingSpeed, metric),
      typed: 5,
    },
    {
      name: "vitamin D in mcg",
      conversion: metricConversion(vitaminD, imperial),
      typed: 15,
    },
    {
      name: "pace in min/mi",
      conversion: workoutConversion("pace", imperial),
      typed: 8.5,
    },
  ])(
    "given $typed typed for $name, when it converts to the canonical unit and back, then it gives the value typed",
    ({ conversion, typed }) => {
      expect(conversion.toDisplay(conversion.fromDisplay(typed))).toBeCloseTo(
        typed,
        exact,
      );
    },
  );
});
