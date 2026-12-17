import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Preferences } from "@/api/generated";
import { stubBrowserLanguages } from "@/test/language";
import { fakePreferences, noPreferences } from "@/test/preferences";
import { renderWithSession } from "@/test/render";

/**
 * Opens the preferences page with `preferences` stored for the user of the
 * session, once its heading shows, and returns the bodies of the PATCH
 * requests that the page sends.
 */
async function openPreferencesPage(
  preferences: Preferences = noPreferences,
  heading = "Preferences",
) {
  const bodies = fakePreferences(preferences);
  const rendered = renderWithSession("/settings/preferences");
  await screen.findByRole("heading", { level: 1, name: heading });
  return { ...rendered, bodies };
}

/** The form of the section named `name`, once it shows. */
function section(name: string) {
  return screen.findByRole("form", { name });
}

/** The dimensions of the units, in the order of their selects. */
const dimensions = [
  "Weight",
  "Distance",
  "Height",
  "Energy",
  "Temperature",
  "Elevation",
] as const;

/** The option shown by each select of the units of `form`, by dimension. */
function shownUnits(form: HTMLElement) {
  const units = within(form).getByRole("group", { name: "Units" });
  return dimensions.map((dimension) => {
    const select = within(units).getByRole<HTMLSelectElement>("combobox", {
      name: dimension,
    });
    return [dimension, select.selectedOptions[0]?.textContent];
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("preferences page", () => {
  describe("display", () => {
    it("given a user without display preferences and a browser in the United States, then each field shows the value it gets by default, marked as the default", async () => {
      stubBrowserLanguages(["en-US"]);
      await openPreferencesPage();

      const form = await section("Display");

      expect(
        within(form).getByRole("combobox", { name: "Language" }),
      ).toHaveDisplayValue("English (default)");
      expect(
        within(form).getByRole("combobox", { name: "Unit system" }),
      ).toHaveDisplayValue("Imperial (default)");
      expect(shownUnits(form)).toEqual([
        ["Weight", "lb (default)"],
        ["Distance", "mi (default)"],
        ["Height", "ft and in (default)"],
        ["Energy", "kcal (default)"],
        ["Temperature", "°F (default)"],
        ["Elevation", "ft (default)"],
      ]);
      expect(
        within(form).getByRole("combobox", { name: "Theme" }),
      ).toHaveDisplayValue("System (default)");
    });

    it("given a user with display preferences, then each field shows the stored value", async () => {
      stubBrowserLanguages(["en-US"]);
      await openPreferencesPage({
        ...noPreferences,
        language: "en",
        unitSystem: "metric",
        units: { ...noPreferences.units, weight: "st", energy: "kJ" },
        theme: "dark",
      });

      const form = await section("Display");

      expect(
        within(form).getByRole("combobox", { name: "Language" }),
      ).toHaveDisplayValue("English");
      expect(
        within(form).getByRole("combobox", { name: "Unit system" }),
      ).toHaveDisplayValue("Metric");
      expect(shownUnits(form)).toEqual([
        ["Weight", "st and lb"],
        ["Distance", "km (default)"],
        ["Height", "cm (default)"],
        ["Energy", "kJ"],
        ["Temperature", "°C (default)"],
        ["Elevation", "m (default)"],
      ]);
      expect(
        within(form).getByRole("combobox", { name: "Theme" }),
      ).toHaveDisplayValue("Dark");
    });

    it("given the display section, when the user changes the units, then the preview next to each selector follows the selection before it is saved", async () => {
      const user = userEvent.setup();
      stubBrowserLanguages(["en-GB"]);
      const { bodies } = await openPreferencesPage();
      const form = await section("Display");
      const units = within(form).getByRole("group", { name: "Units" });
      const select = (name: string) =>
        within(units).getByRole("combobox", { name });

      expect(select("Weight")).toHaveAccessibleDescription("72.4 kg");
      expect(select("Energy")).toHaveAccessibleDescription("2,150 kcal");

      await user.selectOptions(
        within(form).getByRole("combobox", { name: "Unit system" }),
        "Imperial",
      );

      expect(select("Weight")).toHaveAccessibleDescription("159.6 lb");
      expect(select("Distance")).toHaveAccessibleDescription("3.11 mi");
      expect(select("Height")).toHaveAccessibleDescription("5 ft 9 in");
      expect(select("Energy")).toHaveAccessibleDescription("2,150 kcal");
      expect(select("Temperature")).toHaveAccessibleDescription("98.2 °F");
      expect(select("Elevation")).toHaveAccessibleDescription("1,148 ft");
      expect(select("Weight")).toHaveDisplayValue("lb (default)");

      await user.selectOptions(select("Weight"), "st and lb");
      await user.selectOptions(select("Energy"), "kJ");

      expect(select("Weight")).toHaveAccessibleDescription("11 st 5.6 lb");
      expect(select("Energy")).toHaveAccessibleDescription("8,996 kJ");
      expect(bodies).toEqual([]);
    });

    it("given the display section, when the user saves it, then it sends the language, the unit system, the units as a whole object and the theme", async () => {
      const user = userEvent.setup();
      stubBrowserLanguages(["en-GB"]);
      const { bodies } = await openPreferencesPage();
      const form = await section("Display");
      const units = within(form).getByRole("group", { name: "Units" });

      await user.selectOptions(
        within(form).getByRole("combobox", { name: "Unit system" }),
        "Metric",
      );
      await user.selectOptions(
        within(units).getByRole("combobox", { name: "Energy" }),
        "kJ",
      );
      await user.selectOptions(
        within(form).getByRole("combobox", { name: "Theme" }),
        "Dark",
      );
      await user.click(within(form).getByRole("button", { name: "Save" }));

      expect(await within(form).findByRole("status")).toHaveTextContent(
        "Display preferences saved.",
      );
      expect(bodies).toEqual([
        {
          language: null,
          unitSystem: "metric",
          units: {
            weight: null,
            distance: null,
            height: null,
            energy: "kJ",
            temperature: null,
            elevation: null,
          },
          theme: "dark",
        },
      ]);
    });

    it("given a user with display preferences, when the user goes back to the default of each field and saves, then it sends null for each", async () => {
      const user = userEvent.setup();
      stubBrowserLanguages(["en-GB"]);
      const { bodies } = await openPreferencesPage({
        ...noPreferences,
        language: "en",
        unitSystem: "imperial",
        units: { ...noPreferences.units, weight: "st", energy: "kJ" },
        theme: "dark",
      });
      const form = await section("Display");
      const units = within(form).getByRole("group", { name: "Units" });

      await user.selectOptions(
        within(form).getByRole("combobox", { name: "Language" }),
        "English (default)",
      );
      await user.selectOptions(
        within(form).getByRole("combobox", { name: "Unit system" }),
        "Metric (default)",
      );
      await user.selectOptions(
        within(units).getByRole("combobox", { name: "Weight" }),
        "kg (default)",
      );
      await user.selectOptions(
        within(units).getByRole("combobox", { name: "Energy" }),
        "kcal (default)",
      );
      await user.selectOptions(
        within(form).getByRole("combobox", { name: "Theme" }),
        "System (default)",
      );
      await user.click(within(form).getByRole("button", { name: "Save" }));

      await within(form).findByRole("status");
      expect(bodies).toEqual([
        {
          language: null,
          unitSystem: null,
          units: {
            weight: null,
            distance: null,
            height: null,
            energy: null,
            temperature: null,
            elevation: null,
          },
          theme: null,
        },
      ]);
    });
  });
});
