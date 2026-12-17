import { describe, expect, it } from "vitest";

import {
  joinCompound,
  metricConversion,
  type CompoundUnit,
} from "@/units/convert";
import {
  differenceFormatter,
  splitCompound,
  unitFormatter,
} from "@/units/format";

/** The narrow no-break space that French puts between groups of thousands. */
const nnbsp = "\u202f";

/** The no-break space that French puts before a percent sign. */
const nbsp = "\u00a0";

describe("unitFormatter", () => {
  it.each([
    // The examples of the issue.
    { unit: "kg", value: 72.4, en: "72.4 kg", fr: "72,4 kg" },
    { unit: "lb", value: 159.61467782185136, en: "159.6 lb", fr: "159,6 lb" },
    {
      unit: "st",
      value: 11.401048415846526,
      en: "11 st 5.6 lb",
      fr: "11 st 5,6 lb",
    },
    // 1.73 m in ft.
    {
      unit: "ftin",
      value: 5.675853018372703,
      en: "5 ft 8 in",
      fr: "5 ft 8 in",
    },
    { unit: "kcal", value: 2150, en: "2,150 kcal", fr: `2${nnbsp}150 kcal` },
    // 5 min 32 s per km, in minutes.
    {
      unit: "min/km",
      value: 5.533333333333333,
      en: "5:32 /km",
      fr: "5:32 /km",
    },
    // Every other unit.
    { unit: "min/mi", value: 8.5, en: "8:30 /mi", fr: "8:30 /mi" },
    { unit: "km", value: 5.4321, en: "5.43 km", fr: "5,43 km" },
    { unit: "mi", value: 3.107, en: "3.11 mi", fr: "3,11 mi" },
    { unit: "cm", value: 173, en: "173 cm", fr: "173 cm" },
    { unit: "cm", value: 82.54, en: "82.5 cm", fr: "82,5 cm" },
    { unit: "in", value: 32.48, en: "32.5 in", fr: "32,5 in" },
    { unit: "kJ", value: 2719.6, en: "2,720 kJ", fr: `2${nnbsp}720 kJ` },
    { unit: "degC", value: 36.64, en: "36.6 °C", fr: "36,6 °C" },
    { unit: "degF", value: 98.6, en: "98.6 °F", fr: "98,6 °F" },
    { unit: "m", value: 12.3, en: "12 m", fr: "12 m" },
    { unit: "ft", value: 40.4, en: "40 ft", fr: "40 ft" },
    { unit: "km/h", value: 5.04, en: "5 km/h", fr: "5 km/h" },
    { unit: "mph", value: 3.13, en: "3.1 mph", fr: "3,1 mph" },
    { unit: "g", value: 85, en: "85 g", fr: "85 g" },
    { unit: "mg", value: 8.24, en: "8.2 mg", fr: "8,2 mg" },
    { unit: "mcg", value: 15, en: "15 µg", fr: "15 µg" },
  ])(
    "given $value in $unit, when it is formatted, then it reads $en in English and $fr in French",
    ({ unit, value, en, fr }) => {
      expect(unitFormatter(unit, "en")(value)).toBe(en);
      expect(unitFormatter(unit, "fr")(value)).toBe(fr);
    },
  );

  it.each([
    { value: 72, en: "72 kg" },
    { value: 72.04, en: "72 kg" },
  ])(
    "given $value kg, when it is formatted, then the zero decimals are left out",
    ({ value, en }) => {
      expect(unitFormatter("kg", "en")(value)).toBe(en);
    },
  );

  it.each([
    // 11 st 13.96 lb rounds to 14 lb, which is a stone more.
    { unit: "st", value: 11.997, en: "12 st" },
    { unit: "st", value: 12, en: "12 st" },
    { unit: "st", value: 0.5, en: "7 lb" },
    { unit: "st", value: 0, en: "0 lb" },
    { unit: "st", value: -0.5, en: "-7 lb" },
    { unit: "st", value: -1.5, en: "-1 st 7 lb" },
    // 5 ft 11.99 in rounds to 12 in, which is a foot more.
    { unit: "ftin", value: 5.999, en: "6 ft" },
    // 1.8288 m in ft, a hair from 6 ft in floating point.
    { unit: "ftin", value: 1.8288 / 0.3048, en: "6 ft" },
    { unit: "ftin", value: 0.5, en: "6 in" },
    { unit: "ftin", value: 5.5, en: "5 ft 6 in" },
  ])(
    "given $value in the compound unit $unit, when it is formatted, then it reads $en, leaving out a part of zero",
    ({ unit, value, en }) => {
      expect(unitFormatter(unit, "en")(value)).toBe(en);
    },
  );

  it.each([
    { unit: "degC", value: -0.04, en: "0 °C" },
    { unit: "degF", value: -0.9, en: "-0.9 °F" },
    { unit: "kg", value: -1.25, en: "-1.3 kg" },
  ])(
    "given a difference of $value in $unit, when it is formatted, then it reads $en, without a minus sign once it rounds to zero",
    ({ unit, value, en }) => {
      expect(unitFormatter(unit, "en")(value)).toBe(en);
    },
  );

  it.each([
    { unit: "min/km", value: 4.9999, en: "5:00 /km" },
    { unit: "min/km", value: 0.75, en: "0:45 /km" },
    { unit: "min/km", value: 75, en: "75:00 /km" },
  ])(
    "given a pace of $value $unit, when it is formatted, then it reads $en, the seconds on two digits",
    ({ unit, value, en }) => {
      expect(unitFormatter(unit, "en")(value)).toBe(en);
    },
  );

  describe("given the canonical unit of a type without a dimension", () => {
    it.each([
      { unit: "count", value: 8432, en: "8,432", fr: `8${nnbsp}432` },
      {
        unit: "count/min",
        value: 72.4,
        en: "72 count/min",
        fr: "72 count/min",
      },
      { unit: "mmHg", value: 118, en: "118 mmHg", fr: "118 mmHg" },
      { unit: "ms", value: 45.3, en: "45 ms", fr: "45 ms" },
      { unit: "fraction", value: 0.973, en: "97.3%", fr: `97,3${nbsp}%` },
      { unit: "s", value: 27120, en: "7h 32m", fr: "7 h 32 min" },
      // A unit of an uncurated type that the table does not know.
      { unit: "furlong", value: 2.25, en: "2.3 furlong", fr: "2,3 furlong" },
    ])(
      "given $value in $unit, when it is formatted, then it reads $en in English and $fr in French",
      ({ unit, value, en, fr }) => {
        expect(unitFormatter(unit, "en")(value)).toBe(en);
        expect(unitFormatter(unit, "fr")(value)).toBe(fr);
      },
    );
  });
});

describe("differenceFormatter", () => {
  it.each([
    // +1 degC is +1.8 degF (criterion 4), written with its sign.
    { unit: "degF", value: 1.8, en: "+1.8 °F", fr: "+1,8 °F" },
    { unit: "degF", value: -0.9, en: "-0.9 °F", fr: "-0,9 °F" },
    { unit: "degC", value: 0, en: "0 °C", fr: "0 °C" },
    { unit: "degC", value: 0.04, en: "0 °C", fr: "0 °C" },
    { unit: "degC", value: -0.04, en: "0 °C", fr: "0 °C" },
    { unit: "kg", value: 1.25, en: "+1.3 kg", fr: "+1,3 kg" },
    { unit: "kcal", value: 1200, en: "+1,200 kcal", fr: `+1${nnbsp}200 kcal` },
    { unit: "st", value: 0.5, en: "+7 lb", fr: "+7 lb" },
    { unit: "st", value: 1.5, en: "+1 st 7 lb", fr: "+1 st 7 lb" },
    { unit: "st", value: -1.5, en: "-1 st 7 lb", fr: "-1 st 7 lb" },
    { unit: "ftin", value: 0.5, en: "+6 in", fr: "+6 in" },
    { unit: "min/km", value: 0.2, en: "+0:12 /km", fr: "+0:12 /km" },
    { unit: "min/km", value: -0.2, en: "-0:12 /km", fr: "-0:12 /km" },
    { unit: "count", value: 1200, en: "+1,200", fr: `+1${nnbsp}200` },
    { unit: "fraction", value: 0.012, en: "+1.2%", fr: `+1,2${nbsp}%` },
    { unit: "s", value: 2700, en: "+45m", fr: "+45 min" },
    { unit: "s", value: -2700, en: "-45m", fr: "-45 min" },
    { unit: "s", value: 0, en: "0s", fr: "0 s" },
    { unit: "furlong", value: 2.25, en: "+2.3 furlong", fr: "+2,3 furlong" },
  ])(
    "given a difference of $value in $unit, when it is formatted, then it reads $en in English and $fr in French, with a sign unless it rounds to zero",
    ({ unit, value, en, fr }) => {
      expect(differenceFormatter(unit, "en")(value)).toBe(en);
      expect(differenceFormatter(unit, "fr")(value)).toBe(fr);
    },
  );
});

describe("splitCompound", () => {
  it.each([
    // 72.4 kg in st.
    { unit: "st", value: 11.401048415846526, whole: 11, rest: 5.6 },
    { unit: "st", value: 11.997, whole: 12, rest: 0 },
    { unit: "st", value: 0.5, whole: 0, rest: 7 },
    // 1.73 m in ft.
    { unit: "ftin", value: 5.675853018372703, whole: 5, rest: 8 },
    { unit: "ftin", value: 1.8288 / 0.3048, whole: 6, rest: 0 },
    { unit: "ftin", value: 5.999, whole: 6, rest: 0 },
  ] as const)(
    "given $value in $unit, when it splits, then it gives $whole and $rest, as the formatter shows them",
    ({ unit, value, whole, rest }) => {
      expect(splitCompound(unit, value)).toEqual({ whole, rest });
    },
  );

  it.each([
    {
      unit: "ftin",
      type: { unit: "m", dimension: "height" },
      whole: 5,
      rest: 8,
    },
    {
      unit: "ftin",
      type: { unit: "m", dimension: "height" },
      whole: 6,
      rest: 11,
    },
    {
      unit: "st",
      type: { unit: "kg", dimension: "weight" },
      whole: 11,
      rest: 5.6,
    },
    {
      unit: "st",
      type: { unit: "kg", dimension: "weight" },
      whole: 9,
      rest: 13.9,
    },
  ] as const satisfies readonly {
    unit: CompoundUnit;
    type: object;
    whole: number;
    rest: number;
  }[])(
    "given $whole and $rest typed in $unit, when they convert to the canonical unit and back, then they split into the values typed",
    ({ unit, type, whole, rest }) => {
      const conversion = metricConversion(type, {
        weight: "st",
        distance: "mi",
        height: "ftin",
        energy: "kcal",
        temperature: "degF",
        elevation: "ft",
      });

      const canonical = conversion.fromDisplay(joinCompound(unit, whole, rest));

      expect(splitCompound(unit, conversion.toDisplay(canonical))).toEqual({
        whole,
        rest,
      });
    },
  );
});
