import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http } from "msw";
import type { ReactNode } from "react";
import { getI18n } from "react-i18next";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Metric, Preferences } from "@/api/generated";
import { answerPreferences, noPreferences } from "@/test/preferences";
import {
  bodyMass,
  fakeMetrics,
  heartRate,
  metricsPath,
} from "@/test/priorities";
import { problemResponse } from "@/test/problem";
import { server } from "@/test/server";
import { preferencesPath } from "@/test/timezone";
import { useUnits } from "@/units/use-units";

/** The body mass, with the dimension that the catalog gives it. */
const bodyMassWeight: Metric = { ...bodyMass, dimension: "weight" };

/** The active energy, cumulative, in kcal. */
const activeEnergy: Metric = {
  ...bodyMass,
  key: "active_energy_burned",
  identifier: "HKQuantityTypeIdentifierActiveEnergyBurned",
  aggregation: "cumulative",
  group: "activity",
  unit: "kcal",
  dimension: "energy",
};

/** The protein of the diet, shown in g whatever the units of the user. */
const protein: Metric = {
  ...bodyMass,
  key: "dietary_protein",
  identifier: "HKQuantityTypeIdentifierDietaryProtein",
  aggregation: "cumulative",
  group: "nutrition",
  dimension: "mass",
  displayUnit: "g",
};

/** A type that the catalog does not list, in its unit as first seen. */
const uncurated: Metric = {
  ...heartRate,
  key: "blood_pressure_mean",
  identifier: "BloodPressureMean",
  curated: false,
  unit: "mmHg",
};

/** The sleeping wrist temperature, in degC, shown as a deviation. */
const wristTemperature: Metric = {
  ...heartRate,
  key: "sleeping_wrist_temperature",
  identifier: "HKQuantityTypeIdentifierAppleSleepingWristTemperature",
  group: "body",
  unit: "degC",
  dimension: "temperature",
};

const metrics = [
  bodyMassWeight,
  activeEnergy,
  protein,
  heartRate,
  uncurated,
  wristTemperature,
];

/** Preferences of the imperial system with energy in kJ. */
const imperialWithKilojoules: Preferences = {
  ...noPreferences,
  unitSystem: "imperial",
  units: { ...noPreferences.units, energy: "kJ" },
};

/** Renders `useUnits` with a fresh QueryClient that does not retry. */
function renderUseUnits() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  function wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
  }
  return renderHook(() => useUnits(), { wrapper });
}

/** Renders `useUnits` and waits for the units of the user. */
async function loadUnits() {
  const hook = renderUseUnits();
  await waitFor(() => {
    expect(hook.result.current.data).toBeDefined();
  });
  return hook;
}

/** The units of the user of `hook`, once loaded. */
function unitsOf(hook: Awaited<ReturnType<typeof loadUnits>>) {
  const units = hook.result.current.data;
  if (units === undefined) {
    throw new Error("the units have not loaded");
  }
  return units;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useUnits", () => {
  it("given imperial preferences with energy in kJ, when the hook loads, then it gives the resolved units of the user", async () => {
    answerPreferences(imperialWithKilojoules);
    fakeMetrics(metrics);

    const units = unitsOf(await loadUnits());

    expect(units.units).toEqual({
      weight: "lb",
      distance: "mi",
      height: "ftin",
      energy: "kJ",
      temperature: "degF",
      elevation: "ft",
    });
  });

  it("given imperial preferences with energy in kJ, when the hook loads, then each metric type converts and formats from its dimension", async () => {
    answerPreferences(imperialWithKilojoules);
    fakeMetrics(metrics);

    const units = unitsOf(await loadUnits());

    const weight = units.metric("body_mass");
    expect(weight.unit).toBe("lb");
    expect(weight.format(weight.toDisplay(72.4))).toBe("159.6 lb");
    expect(weight.fromDisplay(1)).toBeCloseTo(0.45359237, 9);

    const energy = units.metric("active_energy_burned");
    expect(energy.format(energy.toDisplay(500))).toBe("2,092 kJ");

    const nutrient = units.metric("dietary_protein");
    expect(nutrient.format(nutrient.toDisplay(0.085))).toBe("85 g");

    const pulse = units.metric("heart_rate");
    expect(pulse.format(pulse.toDisplay(72))).toBe("72 count/min");

    const pressure = units.metric("blood_pressure_mean");
    expect(pressure.format(pressure.toDisplay(118))).toBe("118 mmHg");
  });

  it("given imperial preferences, when the hook loads, then a difference converts without the offset and formats with its sign", async () => {
    answerPreferences(imperialWithKilojoules);
    fakeMetrics(metrics);

    const units = unitsOf(await loadUnits());

    const deviation = units.metric("sleeping_wrist_temperature");
    expect(deviation.formatDifference(deviation.toDisplayDifference(1))).toBe(
      "+1.8 °F",
    );
  });

  it("given imperial preferences, when the hook loads, then the fields of a workout follow the units of the user", async () => {
    answerPreferences(imperialWithKilojoules);
    fakeMetrics(metrics);

    const units = unitsOf(await loadUnits());

    const distance = units.workout("distance");
    expect(distance.format(distance.toDisplay(1609.344))).toBe("1 mi");
    const pace = units.workout("pace");
    // 8 min 30 s per mile, in s/m.
    expect(pace.format(pace.toDisplay(510 / 1609.344))).toBe("8:30 /mi");
  });

  it.each([
    { locale: "en-US", expected: "159.6 lb" },
    { locale: "fr-FR", expected: "72.4 kg" },
  ])(
    "given no unit system and the browser locale $locale, when the hook loads, then values show in the system of the locale",
    async ({ locale, expected }) => {
      vi.spyOn(navigator, "language", "get").mockReturnValue(locale);
      answerPreferences(noPreferences);
      fakeMetrics(metrics);

      const weight = unitsOf(await loadUnits()).metric("body_mass");

      expect(weight.format(weight.toDisplay(72.4))).toBe(expected);
    },
  );

  it("given the app in French, when the hook loads, then the formatters write the number format of French", async () => {
    await getI18n().changeLanguage("fr");
    answerPreferences({ ...noPreferences, unitSystem: "metric" });
    fakeMetrics(metrics);

    const weight = unitsOf(await loadUnits()).metric("body_mass");

    expect(weight.format(72.4)).toBe("72,4 kg");
  });

  it("given loaded units, when the language changes, then the formatters follow it", async () => {
    answerPreferences({ ...noPreferences, unitSystem: "metric" });
    fakeMetrics(metrics);
    const hook = await loadUnits();
    expect(unitsOf(hook).metric("body_mass").format(72.4)).toBe("72.4 kg");

    await act(() => getI18n().changeLanguage("fr"));

    expect(unitsOf(hook).metric("body_mass").format(72.4)).toBe("72,4 kg");
  });

  it("given loaded units, when the component renders again, then a type gives the same formatter", async () => {
    answerPreferences({ ...noPreferences, unitSystem: "metric" });
    fakeMetrics(metrics);
    const hook = await loadUnits();
    const before = unitsOf(hook).metric("body_mass").format;

    hook.rerender();

    expect(unitsOf(hook).metric("body_mass").format).toBe(before);
  });

  it("given a key that the metric types do not list, when the hook gives its unit, then values show as they are, without a unit", async () => {
    answerPreferences({ ...noPreferences, unitSystem: "imperial" });
    fakeMetrics(metrics);

    const unknown = unitsOf(await loadUnits()).metric("not_a_type");

    expect(unknown.toDisplay(72.4)).toBe(72.4);
    expect(unknown.format(1234)).toBe("1,234");
  });

  it("given the requests still running, when the hook renders, then it has no units yet", () => {
    answerPreferences();
    fakeMetrics(metrics);

    const hook = renderUseUnits();

    expect(hook.result.current.data).toBeUndefined();
    expect(hook.result.current.error).toBeNull();
  });

  it.each([
    { path: preferencesPath, name: "the preferences" },
    { path: metricsPath, name: "the metric types" },
  ])(
    "given $name failing, when the hook loads, then it gives the error and no units",
    async ({ path }) => {
      answerPreferences();
      fakeMetrics(metrics);
      server.use(
        http.get(path, () =>
          problemResponse({
            title: "Internal Server Error",
            status: 500,
            code: "internal",
          }),
        ),
      );

      const hook = renderUseUnits();

      await waitFor(() => {
        expect(hook.result.current.error).toMatchObject({ code: "internal" });
      });
      expect(hook.result.current.data).toBeUndefined();
    },
  );
});
