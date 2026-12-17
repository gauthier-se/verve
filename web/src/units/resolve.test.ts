import { describe, expect, it } from "vitest";

import type { Units } from "@/api/generated";
import { localeUnitSystem, resolveUnits } from "@/units/resolve";

/** The overrides of a user who chose none. */
const noOverrides: Units = {
  weight: null,
  distance: null,
  height: null,
  energy: null,
  temperature: null,
  elevation: null,
};

describe("localeUnitSystem", () => {
  it.each([
    { locale: "en-US", expected: "imperial" },
    { locale: "es-US", expected: "imperial" },
    { locale: "en-LR", expected: "imperial" },
    { locale: "my-MM", expected: "imperial" },
    // Without a region, the likely subtags give one: en-Latn-US, my-Mymr-MM
    // and vai-Vaii-LR.
    { locale: "en", expected: "imperial" },
    { locale: "my", expected: "imperial" },
    { locale: "vai", expected: "imperial" },
    { locale: "en-GB", expected: "metric" },
    { locale: "fr", expected: "metric" },
    { locale: "fr-FR", expected: "metric" },
    { locale: "en-CA", expected: "metric" },
    { locale: "de", expected: "metric" },
    { locale: "zh", expected: "metric" },
    // A locale that Intl.Locale refuses has no region.
    { locale: "", expected: "metric" },
    { locale: "not a locale", expected: "metric" },
  ] as const)(
    "given the browser locale $locale, when the user has no unit system, then they get $expected",
    ({ locale, expected }) => {
      expect(localeUnitSystem(locale)).toBe(expected);
    },
  );
});

describe("resolveUnits", () => {
  it.each([
    {
      unitSystem: "metric",
      expected: {
        weight: "kg",
        distance: "km",
        height: "cm",
        energy: "kcal",
        temperature: "degC",
        elevation: "m",
      },
    },
    {
      unitSystem: "imperial",
      expected: {
        weight: "lb",
        distance: "mi",
        height: "ftin",
        energy: "kcal",
        temperature: "degF",
        elevation: "ft",
      },
    },
  ] as const)(
    "given the unit system $unitSystem without overrides, when the units resolve, then they are the units of the system",
    ({ unitSystem, expected }) => {
      expect(resolveUnits({ unitSystem, units: noOverrides }, "fr-FR")).toEqual(
        expected,
      );
    },
  );

  it.each([
    { locale: "en-US", weight: "lb", temperature: "degF" },
    { locale: "fr-FR", weight: "kg", temperature: "degC" },
  ] as const)(
    "given no unit system and the browser locale $locale, when the units resolve, then they follow the system of the locale",
    ({ locale, weight, temperature }) => {
      const units = resolveUnits(
        { unitSystem: null, units: noOverrides },
        locale,
      );

      expect(units.weight).toBe(weight);
      expect(units.temperature).toBe(temperature);
    },
  );

  it("given a unit system, when the units resolve, then the browser locale does not count", () => {
    expect(
      resolveUnits({ unitSystem: "metric", units: noOverrides }, "en-US")
        .weight,
    ).toBe("kg");
  });

  it.each([
    {
      unitSystem: "metric",
      override: { energy: "kJ" },
      expected: {
        weight: "kg",
        distance: "km",
        height: "cm",
        energy: "kJ",
        temperature: "degC",
        elevation: "m",
      },
    },
    {
      unitSystem: "imperial",
      override: { energy: "kJ" },
      expected: {
        weight: "lb",
        distance: "mi",
        height: "ftin",
        energy: "kJ",
        temperature: "degF",
        elevation: "ft",
      },
    },
    {
      unitSystem: "metric",
      override: { weight: "st" },
      expected: {
        weight: "st",
        distance: "km",
        height: "cm",
        energy: "kcal",
        temperature: "degC",
        elevation: "m",
      },
    },
    {
      unitSystem: "imperial",
      override: { distance: "km", height: "cm", elevation: "m" },
      expected: {
        weight: "lb",
        distance: "km",
        height: "cm",
        energy: "kcal",
        temperature: "degF",
        elevation: "m",
      },
    },
    {
      unitSystem: "metric",
      override: { temperature: "degF" },
      expected: {
        weight: "kg",
        distance: "km",
        height: "cm",
        energy: "kcal",
        temperature: "degF",
        elevation: "m",
      },
    },
  ] as const)(
    "given $unitSystem with the override $override, when the units resolve, then the override replaces the unit of its dimension only",
    ({ unitSystem, override, expected }) => {
      expect(
        resolveUnits(
          { unitSystem, units: { ...noOverrides, ...override } },
          "fr-FR",
        ),
      ).toEqual(expected);
    },
  );
});
