import { QueryClientProvider } from "@tanstack/react-query";
import { renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { http } from "msw";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CurrentUser, Preferences } from "@/api/generated";
import {
  answerHeartRate,
  estimatedHeartRate,
  noHeartRate,
} from "@/test/heart-rate";
import { startInLanguage, stubBrowserLanguages } from "@/test/language";
import { fakePreferences, noPreferences } from "@/test/preferences";
import { openPreferencesPage as openPage } from "@/test/preferences-page";
import { fakeMetrics } from "@/test/priorities";
import { rejection } from "@/test/problem";
import { fakeProfile, profilePath } from "@/test/profile";
import { renderWithSession } from "@/test/render";
import { member, server } from "@/test/server";
import { preferencesPath, stubBrowserTimezone } from "@/test/timezone";
import { dashboardToken, fakeTokens } from "@/test/tokens";
import { useUnits } from "@/units/use-units";

/**
 * Opens the preferences page with `preferences` stored for the user of the
 * session, once its heading shows, and returns the bodies of the PATCH
 * requests that the page sends.
 */
function openPreferencesPage(
  preferences: Preferences = noPreferences,
  heading = "Preferences",
  user: CurrentUser = { ...member, timezone: preferences.timezone },
) {
  return openPage({ preferences, heading, user });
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

/** The option of `select` whose text matches `name`. */
function option(select: HTMLElement, name: string | RegExp) {
  return within(select).getByRole<HTMLOptionElement>("option", { name });
}

/** Saves the section of `form` with its button, named `name`. */
async function save(user: UserEvent, form: HTMLElement, name = "Save") {
  await user.click(within(form).getByRole("button", { name }));
}

/** Replaces the text of `field` with `text`. */
async function retype(user: UserEvent, field: HTMLElement, text: string) {
  await user.clear(field);
  await user.type(field, text);
}

/** An hour written as in English, such as 6:00 PM, whatever its space. */
function englishHour(hour: string, suffix = "") {
  const [time, period] = hour.split(" ");
  return new RegExp(`^${time ?? ""}\\s${period ?? ""}${suffix}$`);
}

/** Moves the focus with Tab until it reaches `target`. */
async function tabTo(user: UserEvent, target: HTMLElement) {
  for (let i = 0; i < 100 && document.activeElement !== target; i++) {
    await user.tab();
  }
  expect(target).toHaveFocus();
}

/** Whether `<html>` shows the dark theme. */
function showsDark() {
  return document.documentElement.classList.contains("dark");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("preferences page", () => {
  it("given the preferences page, then its sections are, in order, Profile, Display, Time, Heart rate and Goals", async () => {
    await openPreferencesPage();
    await section("Goals");

    expect(
      within(screen.getByRole("main"))
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual(["Profile", "Display", "Time", "Heart rate", "Goals"]);
    expect(
      screen
        .getAllByRole("form")
        .map((form) => form.getAttribute("aria-labelledby")),
    ).toEqual(
      within(screen.getByRole("main"))
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.id),
    );
  });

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

  describe("time", () => {
    it("given a user with a timezone and no other time preference, then the timezone field holds it with its note on recomputation, and each other field shows the value it gets by default, marked as the default", async () => {
      stubBrowserTimezone("Asia/Tokyo");
      await openPreferencesPage();

      const form = await section("Time");

      const timezone = within(form).getByRole("textbox", { name: "Timezone" });
      expect(timezone).toHaveValue("Europe/Paris");
      expect(timezone).toHaveAccessibleDescription(
        "Your days start at midnight in this timezone. Changing it recomputes your hourly and daily values in the background.",
      );
      expect(
        within(form).getByRole("combobox", { name: "Week start" }),
      ).toHaveDisplayValue("Monday (default)");
      expect(
        within(form).getByRole("combobox", { name: "Sleep window start" }),
      ).toHaveDisplayValue(englishHour("6:00 PM", " \\(default\\)"));
      const stale = within(form).getByRole("textbox", {
        name: "Stale threshold (hours)",
      });
      expect(stale).toHaveValue("24");
      expect(stale).toHaveAccessibleDescription(
        "A source without data for this long counts as stale. Default value.",
      );
    });

    it("given a user without a timezone, then the timezone field holds the zone of the browser", async () => {
      const user = userEvent.setup();
      stubBrowserTimezone("Asia/Tokyo");
      fakePreferences({ ...noPreferences, timezone: null });
      fakeProfile();
      answerHeartRate(noHeartRate);
      renderWithSession("/settings/preferences", { ...member, timezone: null });
      // The first-login dialog asks for the timezone too: put it off.
      await screen.findByRole("dialog", { name: "Confirm your timezone" });
      await user.keyboard("{Escape}");
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });

      const form = await section("Time");

      expect(
        within(form).getByRole("textbox", { name: "Timezone" }),
      ).toHaveValue("Asia/Tokyo");
    });

    it("given the app in French, then the sleep window shows each hour of the day in French", async () => {
      await startInLanguage("fr");
      await openPreferencesPage(noPreferences, "Préférences");

      const form = await section("Heure");

      const sleepWindow = within(form).getByRole("combobox", {
        name: "Début de la fenêtre de sommeil",
      });
      expect(sleepWindow).toHaveDisplayValue("18:00 (par défaut)");
      expect(
        within(sleepWindow)
          .getAllByRole("option")
          .slice(1)
          .map((hour) => hour.textContent),
      ).toEqual(
        Array.from(
          { length: 24 },
          (_, hour) => `${String(hour).padStart(2, "0")}:00`,
        ),
      );
    });

    it("given the time section, when the user saves it, then it sends the timezone, the week start, the sleep window and the stale threshold", async () => {
      const user = userEvent.setup();
      const { bodies } = await openPreferencesPage();
      const form = await section("Time");

      await retype(
        user,
        within(form).getByRole("textbox", { name: "Timezone" }),
        "America/New_York",
      );
      await user.selectOptions(
        within(form).getByRole("combobox", { name: "Week start" }),
        "Sunday",
      );
      const sleepWindow = within(form).getByRole("combobox", {
        name: "Sleep window start",
      });
      await user.selectOptions(
        sleepWindow,
        option(sleepWindow, englishHour("8:00 PM")),
      );
      await retype(
        user,
        within(form).getByRole("textbox", { name: "Stale threshold (hours)" }),
        "12",
      );
      await save(user, form);

      expect(await within(form).findByRole("status")).toHaveTextContent(
        "Time preferences saved.",
      );
      expect(bodies).toEqual([
        {
          timezone: "America/New_York",
          weekStart: "sunday",
          sleepWindowStart: 20,
          staleThresholdHours: 12,
        },
      ]);
    });

    it("given a user with time preferences, when the user goes back to the default of each and saves, then it sends null for each, the timezone aside", async () => {
      const user = userEvent.setup();
      const { bodies } = await openPreferencesPage({
        ...noPreferences,
        weekStart: "sunday",
        sleepWindowStart: 20,
        staleThresholdHours: 12,
      });
      const form = await section("Time");
      const weekStart = within(form).getByRole("combobox", {
        name: "Week start",
      });
      const sleepWindow = within(form).getByRole("combobox", {
        name: "Sleep window start",
      });
      const stale = within(form).getByRole("textbox", {
        name: "Stale threshold (hours)",
      });
      expect(weekStart).toHaveDisplayValue("Sunday");
      expect(sleepWindow).toHaveDisplayValue(englishHour("8:00 PM"));
      expect(stale).toHaveValue("12");
      expect(stale).toHaveAccessibleDescription(
        "A source without data for this long counts as stale.",
      );

      await user.selectOptions(weekStart, "Monday (default)");
      await user.selectOptions(
        sleepWindow,
        option(sleepWindow, englishHour("6:00 PM", " \\(default\\)")),
      );
      await user.click(
        within(form).getByRole("button", {
          name: "Use the default for Stale threshold (hours)",
        }),
      );

      expect(stale).toHaveValue("24");
      expect(stale).toHaveAccessibleDescription(
        "A source without data for this long counts as stale. Default value.",
      );
      await save(user, form);
      await within(form).findByRole("status");
      expect(bodies).toEqual([
        {
          timezone: "Europe/Paris",
          weekStart: null,
          sleepWindowStart: null,
          staleThresholdHours: null,
        },
      ]);
    });

    it("given the time section, when the user saves a timezone, then the dates of every page show in the new zone", async () => {
      const user = userEvent.setup();
      // Created on October 2 in Paris, and still on October 1 in New York.
      fakeTokens([{ ...dashboardToken, createdAt: "2026-10-01T23:30:00Z" }]);
      await openPreferencesPage();
      const form = await section("Time");

      await retype(
        user,
        within(form).getByRole("textbox", { name: "Timezone" }),
        "America/New_York",
      );
      await save(user, form);
      await within(form).findByRole("status");

      const navigation = screen.getByRole("navigation", { name: "Settings" });
      await user.click(
        within(navigation).getByRole("link", { name: "API tokens" }),
      );
      const table = await screen.findByRole("table", { name: "API tokens" });
      const [, row] = within(table).getAllByRole("row");
      expect(row && within(row).getAllByRole("cell")[3]).toHaveTextContent(
        "Oct 1, 2026",
      );
    });

    it.each([
      {
        name: "an empty timezone",
        field: "Timezone",
        text: "",
        message: "Enter a timezone.",
      },
      {
        name: "a stale threshold of 0 hours",
        field: "Stale threshold (hours)",
        text: "0",
        message: "Enter a whole number from 1 to 168.",
      },
      {
        name: "a stale threshold of 1.5 hours",
        field: "Stale threshold (hours)",
        text: "1.5",
        message: "Enter a whole number from 1 to 168.",
      },
    ])(
      "given $name, when the user saves the time section, then the field says what it takes and nothing is sent",
      async ({ field, text, message }) => {
        const user = userEvent.setup();
        const { bodies } = await openPreferencesPage();
        const form = await section("Time");
        const input = within(form).getByRole("textbox", { name: field });

        await user.clear(input);
        if (text !== "") {
          await user.type(input, text);
        }
        await save(user, form);

        expect(input).toHaveAttribute("aria-invalid", "true");
        expect(input).toHaveAccessibleDescription(
          expect.stringContaining(message),
        );
        expect(bodies).toEqual([]);
      },
    );
  });

  describe("goals", () => {
    it("given a user without goals, then each goal shows the value it gets by default, marked as the default", async () => {
      await openPreferencesPage();

      const form = await section("Goals");

      const steps = within(form).getByRole("textbox", { name: "Daily steps" });
      expect(steps).toHaveValue("10000");
      expect(steps).toHaveAccessibleDescription("Default value.");
      const sleep = within(form).getByRole("group", { name: "Sleep goal" });
      expect(sleep).toHaveAccessibleDescription("Default value.");
      expect(within(sleep).getByRole("textbox", { name: "Hours" })).toHaveValue(
        "8",
      );
      expect(
        within(sleep).getByRole("textbox", { name: "Minutes" }),
      ).toHaveValue("0");
      const exercise = within(form).getByRole("textbox", {
        name: "Weekly exercise (minutes)",
      });
      expect(exercise).toHaveValue("150");
      expect(exercise).toHaveAccessibleDescription("Default value.");
      expect(
        within(form).queryByRole("button", { name: /^Use the default/ }),
      ).not.toBeInTheDocument();
    });

    it("given a user with goals, then each goal shows its value, the sleep goal in hours and minutes", async () => {
      await openPreferencesPage({
        ...noPreferences,
        goals: { steps: 8000, sleepMinutes: 450, exerciseMinutesPerWeek: 200 },
      });

      const form = await section("Goals");

      const steps = within(form).getByRole("textbox", { name: "Daily steps" });
      expect(steps).toHaveValue("8000");
      expect(steps).not.toHaveAccessibleDescription();
      const sleep = within(form).getByRole("group", { name: "Sleep goal" });
      expect(within(sleep).getByRole("textbox", { name: "Hours" })).toHaveValue(
        "7",
      );
      expect(
        within(sleep).getByRole("textbox", { name: "Minutes" }),
      ).toHaveValue("30");
      expect(
        within(form).getByRole("textbox", {
          name: "Weekly exercise (minutes)",
        }),
      ).toHaveValue("200");
    });

    it("given the goals section, when the user saves it, then it sends the goals as a whole object, the sleep goal in minutes", async () => {
      const user = userEvent.setup();
      const { bodies } = await openPreferencesPage();
      const form = await section("Goals");
      const sleep = within(form).getByRole("group", { name: "Sleep goal" });

      await retype(
        user,
        within(form).getByRole("textbox", { name: "Daily steps" }),
        "8000",
      );
      await retype(
        user,
        within(sleep).getByRole("textbox", { name: "Hours" }),
        "7",
      );
      await retype(
        user,
        within(sleep).getByRole("textbox", { name: "Minutes" }),
        "30",
      );
      await save(user, form);

      expect(await within(form).findByRole("status")).toHaveTextContent(
        "Goals saved.",
      );
      expect(bodies).toEqual([
        {
          goals: {
            steps: 8000,
            sleepMinutes: 450,
            exerciseMinutesPerWeek: null,
          },
        },
      ]);
    });

    it("given a user with goals, when the user goes back to the default of each and saves, then it sends null for each", async () => {
      const user = userEvent.setup();
      const { bodies } = await openPreferencesPage({
        ...noPreferences,
        goals: { steps: 8000, sleepMinutes: 450, exerciseMinutesPerWeek: 200 },
      });
      const form = await section("Goals");

      for (const field of [
        "Daily steps",
        "Sleep goal",
        "Weekly exercise (minutes)",
      ]) {
        await user.click(
          within(form).getByRole("button", {
            name: `Use the default for ${field}`,
          }),
        );
      }

      expect(
        within(form).getByRole("textbox", { name: "Daily steps" }),
      ).toHaveValue("10000");
      const sleep = within(form).getByRole("group", { name: "Sleep goal" });
      expect(sleep).toHaveAccessibleDescription("Default value.");
      expect(within(sleep).getByRole("textbox", { name: "Hours" })).toHaveValue(
        "8",
      );
      await save(user, form);
      await within(form).findByRole("status");
      expect(bodies).toEqual([
        {
          goals: {
            steps: null,
            sleepMinutes: null,
            exerciseMinutesPerWeek: null,
          },
        },
      ]);
    });

    it.each([
      {
        name: "0 daily steps",
        field: (form: HTMLElement) =>
          within(form).getByRole("textbox", { name: "Daily steps" }),
        text: "0",
        message: "Enter a whole number from 1 to 100,000.",
      },
      {
        name: "100,001 daily steps",
        field: (form: HTMLElement) =>
          within(form).getByRole("textbox", { name: "Daily steps" }),
        text: "100001",
        message: "Enter a whole number from 1 to 100,000.",
      },
      {
        name: "a sleep goal of 17 hours",
        field: (form: HTMLElement) =>
          within(
            within(form).getByRole("group", { name: "Sleep goal" }),
          ).getByRole("textbox", { name: "Hours" }),
        text: "17",
        message: "Enter whole hours and minutes, from 1h to 16h.",
      },
      {
        name: "a sleep goal of 8 hours and 60 minutes",
        field: (form: HTMLElement) =>
          within(
            within(form).getByRole("group", { name: "Sleep goal" }),
          ).getByRole("textbox", { name: "Minutes" }),
        text: "60",
        message: "Enter whole hours and minutes, from 1h to 16h.",
      },
      {
        name: "no weekly exercise",
        field: (form: HTMLElement) =>
          within(form).getByRole("textbox", {
            name: "Weekly exercise (minutes)",
          }),
        text: "",
        message: "Enter a whole number from 1 to 3,000.",
      },
    ])(
      "given $name, when the user saves the goals, then the field says what it takes and nothing is sent",
      async ({ field, text, message }) => {
        const user = userEvent.setup();
        const { bodies } = await openPreferencesPage();
        const form = await section("Goals");
        const input = field(form);

        await user.clear(input);
        if (text !== "") {
          await user.type(input, text);
        }
        await save(user, form);

        expect(input).toHaveAttribute("aria-invalid", "true");
        expect(input).toHaveAccessibleDescription(
          expect.stringContaining(message),
        );
        expect(bodies).toEqual([]);
      },
    );
  });

  describe("sections", () => {
    it("given edits in the display and the goals sections, when the user saves the goals, then the edits of the display stay, and saving them later sends them", async () => {
      const user = userEvent.setup();
      stubBrowserLanguages(["en-GB"]);
      const { bodies } = await openPreferencesPage();
      const display = await section("Display");
      const goals = await section("Goals");
      const theme = within(display).getByRole("combobox", { name: "Theme" });

      await user.selectOptions(theme, "Dark");
      await retype(
        user,
        within(goals).getByRole("textbox", { name: "Daily steps" }),
        "8000",
      );
      await save(user, goals);
      await within(goals).findByRole("status");

      expect(theme).toHaveDisplayValue("Dark");
      expect(bodies).toEqual([
        {
          goals: {
            steps: 8000,
            sleepMinutes: null,
            exerciseMinutesPerWeek: null,
          },
        },
      ]);

      await save(user, display);
      await within(display).findByRole("status");
      expect(bodies[1]).toMatchObject({ theme: "dark" });
      expect(
        within(goals).getByRole("textbox", { name: "Daily steps" }),
      ).toHaveValue("8000");
    });

    it("given edits in the time section, when the user saves the display, then the edits of the time section stay", async () => {
      const user = userEvent.setup();
      await openPreferencesPage();
      const display = await section("Display");
      const time = await section("Time");
      const timezone = within(time).getByRole("textbox", { name: "Timezone" });

      await retype(user, timezone, "America/New_York");
      await user.selectOptions(
        within(display).getByRole("combobox", { name: "Theme" }),
        "Light",
      );
      await save(user, display);
      await within(display).findByRole("status");

      expect(timezone).toHaveValue("America/New_York");
    });
    it("given edits in the display and the goals sections, when the user saves a new timezone, which loads the page again, then the edits of the other sections stay", async () => {
      const user = userEvent.setup();
      stubBrowserLanguages(["en-GB"]);
      await openPreferencesPage();
      const display = await section("Display");
      const time = await section("Time");
      const goals = await section("Goals");

      await user.selectOptions(
        within(display).getByRole("combobox", { name: "Theme" }),
        "Dark",
      );
      await retype(
        user,
        within(goals).getByRole("textbox", { name: "Daily steps" }),
        "8000",
      );
      await retype(
        user,
        within(time).getByRole("textbox", { name: "Timezone" }),
        "America/New_York",
      );
      await save(user, time);
      await within(time).findByRole("status");

      expect(
        within(await section("Display")).getByRole("combobox", {
          name: "Theme",
        }),
      ).toHaveDisplayValue("Dark");
      expect(
        within(await section("Goals")).getByRole("textbox", {
          name: "Daily steps",
        }),
      ).toHaveValue("8000");
    });
  });

  describe("errors", () => {
    it.each([
      {
        code: "language_unsupported",
        section: "Display",
        edit: (user: UserEvent, form: HTMLElement) =>
          user.selectOptions(
            within(form).getByRole("combobox", { name: "Language" }),
            "Français",
          ),
        field: (form: HTMLElement) =>
          within(form).getByRole("combobox", { name: "Language" }),
        entered: "Français",
        message: "Verve does not support this language.",
      },
      {
        code: "unit_system_invalid",
        section: "Display",
        edit: (user: UserEvent, form: HTMLElement) =>
          user.selectOptions(
            within(form).getByRole("combobox", { name: "Unit system" }),
            "Imperial",
          ),
        field: (form: HTMLElement) =>
          within(form).getByRole("combobox", { name: "Unit system" }),
        entered: "Imperial",
        message: "Choose the metric or the imperial system.",
      },
      {
        code: "theme_invalid",
        section: "Display",
        edit: (user: UserEvent, form: HTMLElement) =>
          user.selectOptions(
            within(form).getByRole("combobox", { name: "Theme" }),
            "Dark",
          ),
        field: (form: HTMLElement) =>
          within(form).getByRole("combobox", { name: "Theme" }),
        entered: "Dark",
        message: "Choose a light, dark or system theme.",
      },
      {
        code: "timezone_invalid",
        section: "Time",
        edit: (user: UserEvent, form: HTMLElement) =>
          retype(
            user,
            within(form).getByRole("textbox", { name: "Timezone" }),
            "Mars/Olympus_Mons",
          ),
        field: (form: HTMLElement) =>
          within(form).getByRole("textbox", { name: "Timezone" }),
        entered: "Mars/Olympus_Mons",
        message:
          "Verve does not know this timezone. Enter a name such as Europe/Paris.",
      },
      {
        code: "week_start_invalid",
        section: "Time",
        edit: (user: UserEvent, form: HTMLElement) =>
          user.selectOptions(
            within(form).getByRole("combobox", { name: "Week start" }),
            "Sunday",
          ),
        field: (form: HTMLElement) =>
          within(form).getByRole("combobox", { name: "Week start" }),
        entered: "Sunday",
        message: "Choose Monday or Sunday.",
      },
      {
        code: "sleep_window_start_invalid",
        section: "Time",
        edit: (user: UserEvent, form: HTMLElement) => {
          const select = within(form).getByRole("combobox", {
            name: "Sleep window start",
          });
          return user.selectOptions(
            select,
            option(select, englishHour("8:00 PM")),
          );
        },
        field: (form: HTMLElement) =>
          within(form).getByRole("combobox", { name: "Sleep window start" }),
        entered: englishHour("8:00 PM"),
        message: "Choose a whole hour from 0 to 23.",
      },
      {
        code: "stale_threshold_hours_invalid",
        section: "Time",
        edit: (user: UserEvent, form: HTMLElement) =>
          retype(
            user,
            within(form).getByRole("textbox", {
              name: "Stale threshold (hours)",
            }),
            "12",
          ),
        field: (form: HTMLElement) =>
          within(form).getByRole("textbox", {
            name: "Stale threshold (hours)",
          }),
        entered: "12",
        message: "Enter a whole number of hours from 1 to 168.",
      },
    ])(
      "given the $section section, when the API answers $code, then its message shows translated next to its field, which keeps what was entered",
      async ({ code, section: name, edit, field, entered, message }) => {
        const user = userEvent.setup();
        stubBrowserLanguages(["en-GB"]);
        await openPreferencesPage();
        server.use(
          http.patch(preferencesPath, () => rejection({ status: 422, code })),
        );
        const form = await section(name);

        await edit(user, form);
        await save(user, form);

        await waitFor(() => {
          expect(field(form)).toHaveAccessibleDescription(
            expect.stringContaining(message),
          );
        });
        expect(field(form)).toHaveAttribute("aria-invalid", "true");
        expect(field(form)).toHaveDisplayValue(entered);
        expect(within(form).queryByRole("alert")).not.toBeInTheDocument();
      },
    );

    it("given the display section, when the API answers units_invalid, then its message shows translated next to the units, which keep what was entered", async () => {
      const user = userEvent.setup();
      stubBrowserLanguages(["en-GB"]);
      await openPreferencesPage();
      server.use(
        http.patch(preferencesPath, () =>
          rejection({ status: 422, code: "units_invalid" }),
        ),
      );
      const form = await section("Display");
      const units = within(form).getByRole("group", { name: "Units" });
      const weight = within(units).getByRole("combobox", { name: "Weight" });

      await user.selectOptions(weight, "st and lb");
      await save(user, form);

      await waitFor(() => {
        expect(units).toHaveAccessibleDescription(
          "One of these units does not fit its dimension.",
        );
      });
      expect(weight).toHaveDisplayValue("st and lb");
    });

    it("given the goals section, when the API answers goals_invalid, then its message shows translated with the goals, which keep what was entered", async () => {
      const user = userEvent.setup();
      await openPreferencesPage();
      server.use(
        http.patch(preferencesPath, () =>
          rejection({ status: 422, code: "goals_invalid" }),
        ),
      );
      const form = await section("Goals");
      const steps = within(form).getByRole("textbox", { name: "Daily steps" });

      await retype(user, steps, "8000");
      await save(user, form);

      expect(await within(form).findByRole("alert")).toHaveTextContent(
        "Verve could not accept these goals: 1 to 100,000 steps, 1h to 16h of sleep and 1 to 3,000 minutes of exercise a week.",
      );
      expect(steps).toHaveValue("8000");
    });

    it("given a section, when the API answers an error about no field, then the section shows its translated message and keeps what was entered", async () => {
      const user = userEvent.setup();
      stubBrowserLanguages(["en-GB"]);
      await openPreferencesPage();
      server.use(
        http.patch(preferencesPath, () =>
          rejection({ status: 422, code: "validation_failed" }),
        ),
      );
      const form = await section("Display");
      const theme = within(form).getByRole("combobox", { name: "Theme" });

      await user.selectOptions(theme, "Dark");
      await save(user, form);

      expect(await within(form).findByRole("alert")).toHaveTextContent(
        "Verve could not accept this request. Reload the page and try again.",
      );
      expect(theme).toHaveDisplayValue("Dark");
    });

    it("given an error of the API, when the user edits the field again, then the message goes", async () => {
      const user = userEvent.setup();
      stubBrowserLanguages(["en-GB"]);
      await openPreferencesPage();
      server.use(
        http.patch(preferencesPath, () =>
          rejection({ status: 422, code: "theme_invalid" }),
        ),
      );
      const form = await section("Display");
      const theme = within(form).getByRole("combobox", { name: "Theme" });
      await user.selectOptions(theme, "Dark");
      await save(user, form);
      await waitFor(() => {
        expect(theme).toHaveAttribute("aria-invalid", "true");
      });

      await user.selectOptions(theme, "Light");

      expect(theme).toHaveAttribute("aria-invalid", "false");
      expect(theme).not.toHaveAccessibleDescription();
    });
  });

  describe("applied at once", () => {
    it("given the display section, when the user saves French as the language, then the page shows in French at once", async () => {
      const user = userEvent.setup();
      stubBrowserLanguages(["en-GB"]);
      await openPreferencesPage();
      const form = await section("Display");

      await user.selectOptions(
        within(form).getByRole("combobox", { name: "Language" }),
        "Français",
      );
      await save(user, form);

      expect(
        await screen.findByRole("heading", { level: 1, name: "Préférences" }),
      ).toBeInTheDocument();
      expect(within(form).getByRole("status")).toHaveTextContent(
        "Préférences d'affichage enregistrées.",
      );
      expect(
        within(form).getByRole("combobox", { name: "Langue" }),
      ).toHaveDisplayValue("Français");
    });

    it("given a light system, when the user saves the dark theme, then the page turns dark at once", async () => {
      const user = userEvent.setup();
      stubBrowserLanguages(["en-GB"]);
      await openPreferencesPage();
      const form = await section("Display");
      expect(showsDark()).toBe(false);

      await user.selectOptions(
        within(form).getByRole("combobox", { name: "Theme" }),
        "Dark",
      );
      await save(user, form);

      await waitFor(() => {
        expect(showsDark()).toBe(true);
      });
    });

    it("given the display section, when the user saves units, then the units of the app follow at once", async () => {
      const user = userEvent.setup();
      stubBrowserLanguages(["en-GB"]);
      fakeMetrics();
      const { queryClient } = await openPreferencesPage();
      const { result } = renderHook(() => useUnits(), {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={queryClient}>
            {children}
          </QueryClientProvider>
        ),
      });
      await waitFor(() => {
        expect(result.current.data?.units.weight).toBe("kg");
      });
      const form = await section("Display");
      const units = within(form).getByRole("group", { name: "Units" });

      await user.selectOptions(
        within(units).getByRole("combobox", { name: "Weight" }),
        "lb",
      );
      await user.selectOptions(
        within(form).getByRole("combobox", { name: "Unit system" }),
        "Imperial",
      );
      await save(user, form);
      await within(form).findByRole("status");

      expect(result.current.data?.units).toEqual({
        weight: "lb",
        distance: "mi",
        height: "ftin",
        energy: "kcal",
        temperature: "degF",
        elevation: "ft",
      });
    });
  });

  describe("keyboard", () => {
    it("given the keyboard only, when the user tabs through the page, then every control of each section takes the focus in order, labeled", async () => {
      const user = userEvent.setup();
      stubBrowserLanguages(["en-GB"]);
      await openPreferencesPage();
      const profile = await section("Profile");
      const display = await section("Display");
      const time = await section("Time");
      const heartRate = await section("Heart rate");
      const goals = await section("Goals");
      const units = within(display).getByRole("group", { name: "Units" });
      const bounds = within(heartRate).getByRole("group", {
        name: "Zone lower bounds (%)",
      });
      const sleep = within(goals).getByRole("group", { name: "Sleep goal" });
      const controls = [
        within(profile).getByLabelText("Date of birth"),
        within(profile).getByRole("combobox", { name: "Sex" }),
        within(profile).getByRole("textbox", { name: "Height (cm)" }),
        within(profile).getByRole("button", { name: "Save" }),
        within(display).getByRole("combobox", { name: "Language" }),
        within(display).getByRole("combobox", { name: "Unit system" }),
        ...dimensions.map((name) =>
          within(units).getByRole("combobox", { name }),
        ),
        within(display).getByRole("combobox", { name: "Theme" }),
        within(display).getByRole("button", { name: "Save" }),
        within(time).getByRole("textbox", { name: "Timezone" }),
        within(time).getByRole("combobox", { name: "Week start" }),
        within(time).getByRole("combobox", { name: "Sleep window start" }),
        within(time).getByRole("textbox", { name: "Stale threshold (hours)" }),
        within(time).getByRole("button", { name: "Save" }),
        await within(heartRate).findByRole("link", {
          name: "Go to the profile",
        }),
        within(heartRate).getByRole("textbox", {
          name: "Manual maximum heart rate (bpm)",
        }),
        within(heartRate).getByRole("textbox", {
          name: "Manual resting heart rate (bpm)",
        }),
        within(heartRate).getByRole("combobox", { name: "Zone method" }),
        ...[1, 2, 3, 4, 5].map((zone) =>
          within(bounds).getByRole("textbox", { name: `Zone ${String(zone)}` }),
        ),
        within(heartRate).getByRole("button", { name: "Save" }),
        within(goals).getByRole("textbox", { name: "Daily steps" }),
        within(sleep).getByRole("textbox", { name: "Hours" }),
        within(sleep).getByRole("textbox", { name: "Minutes" }),
        within(goals).getByRole("textbox", {
          name: "Weekly exercise (minutes)",
        }),
        within(goals).getByRole("button", { name: "Save" }),
      ];

      const [first, ...rest] = controls;
      if (first === undefined) {
        throw new Error("the page has no control");
      }
      await tabTo(user, first);
      for (const control of rest) {
        await user.tab();
        expect(control).toHaveFocus();
      }
    });

    it("given imperial units, a suggested maximum and zone bounds of the user, when the user tabs through the Profile and Heart rate sections, then the feet, the inches, the suggestion and the default of the bounds take the focus in order, labeled", async () => {
      const user = userEvent.setup();
      await openPage({
        preferences: {
          ...noPreferences,
          unitSystem: "imperial",
          heartRate: {
            ...noPreferences.heartRate,
            zoneBounds: [55, 65, 75, 85, 95],
          },
        },
        heartRate: [{ ...estimatedHeartRate, suggestedMaxHeartRate: 191 }],
      });
      const profile = await section("Profile");
      const heartRate = await section("Heart rate");
      const height = within(profile).getByRole("group", { name: "Height" });
      const bounds = within(heartRate).getByRole("group", {
        name: "Zone lower bounds (%)",
      });
      const sequences = [
        [
          within(profile).getByLabelText("Date of birth"),
          within(profile).getByRole("combobox", { name: "Sex" }),
          within(height).getByRole("textbox", { name: "Feet" }),
          within(height).getByRole("textbox", { name: "Inches" }),
          within(profile).getByRole("button", { name: "Save" }),
        ],
        [
          await within(heartRate).findByRole("button", {
            name: "Use 191 bpm as the maximum",
          }),
          within(heartRate).getByRole("textbox", {
            name: "Manual maximum heart rate (bpm)",
          }),
          within(heartRate).getByRole("textbox", {
            name: "Manual resting heart rate (bpm)",
          }),
          within(heartRate).getByRole("combobox", { name: "Zone method" }),
          ...[1, 2, 3, 4, 5].map((zone) =>
            within(bounds).getByRole("textbox", {
              name: `Zone ${String(zone)}`,
            }),
          ),
          within(bounds).getByRole("button", {
            name: "Use the default for Zone lower bounds (%)",
          }),
          within(heartRate).getByRole("button", { name: "Save" }),
        ],
      ];

      for (const [first, ...rest] of sequences) {
        if (first === undefined) {
          throw new Error("the section has no control");
        }
        await tabTo(user, first);
        for (const control of rest) {
          await user.tab();
          expect(control).toHaveFocus();
        }
      }
    });

    it("given zone bounds of the user, when the user goes back to their default with the keyboard, then the focus goes to the first bound", async () => {
      const user = userEvent.setup();
      await openPage({
        preferences: {
          ...noPreferences,
          heartRate: {
            ...noPreferences.heartRate,
            zoneBounds: [55, 65, 75, 85, 95],
          },
        },
      });
      const form = await section("Heart rate");
      const bounds = within(form).getByRole("group", {
        name: "Zone lower bounds (%)",
      });

      await tabTo(
        user,
        within(bounds).getByRole("button", {
          name: "Use the default for Zone lower bounds (%)",
        }),
      );
      await user.keyboard("{Enter}");

      const first = within(bounds).getByRole("textbox", { name: "Zone 1" });
      expect(first).toHaveFocus();
      expect(first).toHaveValue("50");
    });

    it("given the keyboard only, when the user saves a timezone, then the time section submits with Enter", async () => {
      const user = userEvent.setup();
      const { bodies } = await openPreferencesPage();
      const form = await section("Time");

      await tabTo(
        user,
        within(form).getByRole("textbox", { name: "Timezone" }),
      );
      await user.keyboard("{Control>}a{/Control}America/New_York{Enter}");

      expect(await within(form).findByRole("status")).toHaveTextContent(
        "Time preferences saved.",
      );
      expect(bodies).toEqual([
        {
          timezone: "America/New_York",
          weekStart: null,
          sleepWindowStart: null,
          staleThresholdHours: null,
        },
      ]);
    });

    it("given the keyboard only, when the user goes back to the default of a goal, then the focus goes back to its field", async () => {
      const user = userEvent.setup();
      await openPreferencesPage({
        ...noPreferences,
        goals: { ...noPreferences.goals, steps: 8000 },
      });
      const form = await section("Goals");
      const steps = within(form).getByRole("textbox", { name: "Daily steps" });

      await tabTo(
        user,
        within(form).getByRole("button", {
          name: "Use the default for Daily steps",
        }),
      );
      await user.keyboard("{Enter}");

      expect(steps).toHaveFocus();
      expect(steps).toHaveValue("10000");
      expect(steps).toHaveAccessibleDescription("Default value.");
    });
  });

  describe("translation", () => {
    it("given the app in French, then every text of the page is translated", async () => {
      await startInLanguage("fr");
      await openPreferencesPage(noPreferences, "Préférences");

      const display = await section("Affichage");
      expect(
        within(display).getByRole("combobox", { name: "Langue" }),
      ).toHaveDisplayValue("Français (par défaut)");
      expect(
        within(display).getByRole("combobox", { name: "Système d'unités" }),
      ).toHaveDisplayValue("Métrique (par défaut)");
      const units = within(display).getByRole("group", { name: "Unités" });
      const frenchUnits = [
        ["Poids", "kg (par défaut)"],
        ["Distance", "km (par défaut)"],
        ["Taille", "cm (par défaut)"],
        ["Énergie", "kcal (par défaut)"],
        ["Température", "°C (par défaut)"],
        ["Altitude", "m (par défaut)"],
      ];
      expect(
        frenchUnits.map(([name = ""]) => [
          name,
          within(units).getByRole<HTMLSelectElement>("combobox", { name })
            .selectedOptions[0]?.textContent,
        ]),
      ).toEqual(frenchUnits);
      expect(
        within(units).getByRole("combobox", { name: "Poids" }),
      ).toHaveAccessibleDescription("72,4 kg");
      expect(
        within(units).getByRole("combobox", { name: "Énergie" }),
      ).toHaveAccessibleDescription(/^2\s150 kcal$/);
      expect(
        within(display).getByRole("combobox", { name: "Thème" }),
      ).toHaveDisplayValue("Système (par défaut)");
      expect(
        within(display).getByRole("button", { name: "Enregistrer" }),
      ).toBeInTheDocument();

      const time = await section("Heure");
      expect(
        within(time).getByRole("textbox", { name: "Fuseau horaire" }),
      ).toHaveAccessibleDescription(
        "Vos journées commencent à minuit dans ce fuseau horaire. Le changer recalcule vos valeurs horaires et quotidiennes en arrière-plan.",
      );
      expect(
        within(time).getByRole("combobox", { name: "Début de la semaine" }),
      ).toHaveDisplayValue("Lundi (par défaut)");
      expect(
        within(time).getByRole("combobox", {
          name: "Début de la fenêtre de sommeil",
        }),
      ).toHaveAccessibleDescription(
        "Le sommeil des 24 heures qui suivent cette heure compte pour la nuit du jour où vous vous réveillez.",
      );
      expect(
        within(time).getByRole("textbox", {
          name: "Seuil d'inactivité (heures)",
        }),
      ).toHaveAccessibleDescription(
        "Une source sans données depuis ce délai est considérée comme inactive. Valeur par défaut.",
      );
      expect(
        within(time).getByRole("button", { name: "Enregistrer" }),
      ).toBeInTheDocument();

      const goals = await section("Objectifs");
      expect(
        within(goals).getByRole("textbox", { name: "Pas par jour" }),
      ).toHaveAccessibleDescription("Valeur par défaut.");
      const sleep = within(goals).getByRole("group", {
        name: "Objectif de sommeil",
      });
      expect(
        within(sleep).getByRole("textbox", { name: "Heures" }),
      ).toBeInTheDocument();
      expect(
        within(sleep).getByRole("textbox", { name: "Minutes" }),
      ).toBeInTheDocument();
      expect(
        within(goals).getByRole("textbox", {
          name: "Exercice par semaine (minutes)",
        }),
      ).toHaveAccessibleDescription("Valeur par défaut.");
      expect(
        within(goals).getByRole("button", { name: "Enregistrer" }),
      ).toBeInTheDocument();
    });

    it("given the app in French and goals, then the buttons that go back to their defaults are translated", async () => {
      await startInLanguage("fr");
      await openPreferencesPage(
        {
          ...noPreferences,
          goals: {
            steps: 8000,
            sleepMinutes: 450,
            exerciseMinutesPerWeek: 200,
          },
        },
        "Préférences",
      );

      const goals = await section("Objectifs");

      expect(
        within(goals)
          .getAllByRole("button", { name: /^Utiliser la valeur par défaut/ })
          .map((button) => button.getAttribute("aria-label")),
      ).toEqual([
        "Utiliser la valeur par défaut pour Pas par jour",
        "Utiliser la valeur par défaut pour Objectif de sommeil",
        "Utiliser la valeur par défaut pour Exercice par semaine (minutes)",
      ]);
    });

    it("given the app in French, values of Apple Health and effective heart rate values, then every text of the profile and heart rate sections is translated", async () => {
      await startInLanguage("fr");
      await openPage({
        profile: {
          dateOfBirth: { value: "1989-04-12", origin: "apple_health" },
          sex: { value: "female", origin: "apple_health" },
          height: { value: 1.72, origin: "apple_health" },
        },
        heartRate: [{ ...estimatedHeartRate, suggestedMaxHeartRate: 191 }],
        heading: "Préférences",
      });

      const profile = await section("Profil");
      expect(
        within(profile).getByText(
          "Un champ laissé vide prend la valeur d'Apple Health, s'il y en a une.",
        ),
      ).toBeInTheDocument();
      expect(
        within(profile).getByLabelText("Date de naissance"),
      ).toHaveAccessibleDescription("Valeur d'Apple Health.");
      const sex = within(profile).getByRole("combobox", { name: "Sexe" });
      expect(sex).toHaveDisplayValue("Femme");
      expect(sex).toHaveAccessibleDescription("Valeur d'Apple Health.");
      expect(
        within(profile).getByRole("textbox", { name: "Taille (cm)" }),
      ).toHaveAccessibleDescription("Valeur d'Apple Health.");
      expect(
        within(profile).getByRole("button", { name: "Enregistrer" }),
      ).toBeInTheDocument();

      const heartRate = await section("Fréquence cardiaque");
      const effective = (term: string) =>
        within(heartRate).getByText(term, { selector: "dt" }).nextElementSibling
          ?.textContent;
      await waitFor(() => {
        expect(effective("Fréquence cardiaque maximale")).toBe(
          "177 bpm, estimée d'après votre âge",
        );
      });
      expect(effective("Fréquence cardiaque au repos")).toBe(
        "52 bpm, médiane des 30 derniers jours",
      );
      expect(
        within(
          within(heartRate).getByRole("list", {
            name: "Zones de fréquence cardiaque",
          }),
        )
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual([
        "Zone 1 : à partir de 89 bpm",
        "Zone 2 : à partir de 106 bpm",
        "Zone 3 : à partir de 124 bpm",
        "Zone 4 : à partir de 142 bpm",
        "Zone 5 : à partir de 159 bpm",
      ]);
      expect(
        within(heartRate).getByText(
          "Votre fréquence cardiaque quotidienne la plus haute des 12 derniers mois est de 191 bpm.",
        ),
      ).toBeInTheDocument();
      expect(
        within(heartRate).getByRole("button", {
          name: "Utiliser 191 bpm comme maximum",
        }),
      ).toBeInTheDocument();
      expect(
        within(heartRate).getByRole("textbox", {
          name: "Fréquence cardiaque maximale manuelle (bpm)",
        }),
      ).toHaveAccessibleDescription(
        "Laissez vide pour l'estimer d'après votre âge.",
      );
      expect(
        within(heartRate).getByRole("textbox", {
          name: "Fréquence cardiaque au repos manuelle (bpm)",
        }),
      ).toHaveAccessibleDescription(
        "Laissez vide pour utiliser la médiane des 30 derniers jours.",
      );
      const method = within(heartRate).getByRole("combobox", {
        name: "Méthode des zones",
      });
      expect(
        within(method)
          .getAllByRole("option")
          .map((option) => option.textContent),
      ).toEqual([
        "Pourcentage du maximum (par défaut)",
        "Pourcentage du maximum",
        "Pourcentage de la réserve cardiaque (Karvonen)",
        "Personnalisée, en bpm",
      ]);
      const bounds = within(heartRate).getByRole("group", {
        name: "Bornes basses des zones (%)",
      });
      expect(bounds).toHaveAccessibleDescription("Valeur par défaut.");
      expect(
        within(bounds)
          .getAllByRole<HTMLInputElement>("textbox")
          .map((zone) => zone.labels?.[0]?.textContent),
      ).toEqual(["Zone 1", "Zone 2", "Zone 3", "Zone 4", "Zone 5"]);
      expect(
        within(heartRate).getByRole("button", { name: "Enregistrer" }),
      ).toBeInTheDocument();
    });

    it("given the app in French, imperial units and no values, then the profile and heart rate sections say so in French", async () => {
      await startInLanguage("fr");
      await openPage({
        preferences: { ...noPreferences, unitSystem: "imperial" },
        heading: "Préférences",
      });

      const profile = await section("Profil");
      const sex = within(profile).getByRole("combobox", { name: "Sexe" });
      expect(
        within(sex)
          .getAllByRole("option")
          .map((option) => option.textContent),
      ).toEqual(["Inconnu", "Femme", "Homme", "Non précisé"]);
      expect(sex).toHaveAccessibleDescription(
        "Les formules utilisent la moyenne des variantes féminine et masculine.",
      );
      const height = within(profile).getByRole("group", { name: "Taille" });
      expect(
        within(height).getByRole("textbox", { name: "Pieds" }),
      ).toBeInTheDocument();
      expect(
        within(height).getByRole("textbox", { name: "Pouces" }),
      ).toBeInTheDocument();

      const heartRate = await section("Fréquence cardiaque");
      expect(
        await within(heartRate).findByText(
          "Verve ne connaît pas votre fréquence cardiaque maximale, dont les zones ont besoin. Saisissez une date de naissance dans votre profil, ou un maximum manuel.",
        ),
      ).toBeInTheDocument();
      expect(
        within(heartRate).getByRole("link", { name: "Aller au profil" }),
      ).toBeInTheDocument();
      const effective = (term: string) =>
        within(heartRate).getByText(term, { selector: "dt" }).nextElementSibling
          ?.textContent;
      expect(effective("Fréquence cardiaque maximale")).toBe("Inconnue");
      expect(effective("Fréquence cardiaque au repos")).toBe(
        "Inconnue : aucune fréquence cardiaque au repos ces 30 derniers jours",
      );
    });

    it("given the app in French and the Karvonen method without a resting heart rate, then the section says in French that the zones need one", async () => {
      await startInLanguage("fr");
      await openPage({
        heartRate: [
          {
            ...estimatedHeartRate,
            restingHeartRate: null,
            zoneMethod: "karvonen",
            zones: null,
          },
        ],
        heading: "Préférences",
      });

      const heartRate = await section("Fréquence cardiaque");

      expect(
        await within(heartRate).findByText(
          "La méthode de Karvonen a besoin d'une fréquence cardiaque au repos : saisissez-en une, ou importez des données de fréquence cardiaque au repos.",
        ),
      ).toBeInTheDocument();
    });

    it.each([
      {
        name: "the profile is saved",
        section: "Profil",
        act: (user: UserEvent, form: HTMLElement) =>
          save(user, form, "Enregistrer"),
        role: "status",
        message: "Profil enregistré.",
      },
      {
        name: "the heart rate settings are saved",
        section: "Fréquence cardiaque",
        act: (user: UserEvent, form: HTMLElement) =>
          save(user, form, "Enregistrer"),
        role: "status",
        message: "Réglages de fréquence cardiaque enregistrés.",
      },
      {
        name: "the display is saved",
        section: "Affichage",
        act: (user: UserEvent, form: HTMLElement) =>
          save(user, form, "Enregistrer"),
        role: "status",
        message: "Préférences d'affichage enregistrées.",
      },
      {
        name: "the time is saved",
        section: "Heure",
        act: (user: UserEvent, form: HTMLElement) =>
          save(user, form, "Enregistrer"),
        role: "status",
        message: "Préférences d'heure enregistrées.",
      },
      {
        name: "the goals are saved",
        section: "Objectifs",
        act: (user: UserEvent, form: HTMLElement) =>
          save(user, form, "Enregistrer"),
        role: "status",
        message: "Objectifs enregistrés.",
      },
    ])(
      "given the app in French, when $name, then the section says so in French",
      async ({ section: name, act, role, message }) => {
        const user = userEvent.setup();
        await startInLanguage("fr");
        await openPreferencesPage(noPreferences, "Préférences");
        const form = await section(name);

        await act(user, form);

        expect(await within(form).findByRole(role)).toHaveTextContent(message);
      },
    );

    it.each([
      {
        name: "100,001 daily steps",
        field: (form: HTMLElement) =>
          within(form).getByRole("textbox", { name: "Pas par jour" }),
        text: "100001",
        message: /^Saisissez un nombre entier de 1 à 100\s000\.$/,
      },
      {
        name: "a sleep goal of 17 hours",
        field: (form: HTMLElement) =>
          within(
            within(form).getByRole("group", { name: "Objectif de sommeil" }),
          ).getByRole("textbox", { name: "Heures" }),
        text: "17",
        message: "Saisissez des heures et des minutes entières, de 1 h à 16 h.",
      },
    ])(
      "given the app in French and $name, when the user saves the goals, then the field says what it takes in French",
      async ({ field, text, message }) => {
        const user = userEvent.setup();
        await startInLanguage("fr");
        await openPreferencesPage(noPreferences, "Préférences");
        const form = await section("Objectifs");

        await retype(user, field(form), text);
        await save(user, form, "Enregistrer");

        expect(field(form)).toHaveAccessibleDescription(message);
      },
    );

    it.each([
      {
        code: "language_unsupported",
        message: "Verve ne prend pas en charge cette langue.",
      },
      {
        code: "theme_invalid",
        message: "Choisissez un thème clair, sombre ou système.",
      },
    ])(
      "given the app in French, when the API answers $code, then the field says so in French",
      async ({ code, message }) => {
        const user = userEvent.setup();
        await startInLanguage("fr");
        await openPreferencesPage(noPreferences, "Préférences");
        server.use(
          http.patch(preferencesPath, () => rejection({ status: 422, code })),
        );
        const form = await section("Affichage");

        await save(user, form, "Enregistrer");

        expect(await within(form).findByText(message)).toBeInTheDocument();
      },
    );
    it.each([
      {
        name: "a height of 300 cm",
        section: "Profil",
        field: (form: HTMLElement) =>
          within(form).getByRole("textbox", { name: "Taille (cm)" }),
        text: "300",
        message: "Saisissez une taille de 50 cm à 250 cm.",
      },
      {
        name: "a maximum heart rate of 250 bpm",
        section: "Fréquence cardiaque",
        field: (form: HTMLElement) =>
          within(form).getByRole("textbox", {
            name: "Fréquence cardiaque maximale manuelle (bpm)",
          }),
        text: "250",
        message: "Saisissez un nombre entier de 100 à 240.",
      },
      {
        name: "a first zone bound of 95 percent",
        section: "Fréquence cardiaque",
        field: (form: HTMLElement) =>
          within(
            within(form).getByRole("group", {
              name: "Bornes basses des zones (%)",
            }),
          ).getByRole("textbox", { name: "Zone 1" }),
        text: "95",
        message: "Saisissez 5 nombres entiers croissants, de 1 à 100.",
      },
    ])(
      "given the app in French and $name, when the user saves, then the field says what it takes in French",
      async ({ section: name, field, text, message }) => {
        const user = userEvent.setup();
        await startInLanguage("fr");
        await openPage({
          preferences: { ...noPreferences, unitSystem: "metric" },
          heading: "Préférences",
        });
        const form = await section(name);

        await retype(user, field(form), text);
        await save(user, form, "Enregistrer");

        expect(field(form)).toHaveAccessibleDescription(
          expect.stringContaining(message),
        );
      },
    );

    it.each([
      {
        code: "date_of_birth_invalid",
        path: profilePath,
        section: "Profil",
        message:
          "Saisissez une date de naissance entre le 1er janvier 1900 et il y a 13 ans.",
      },
      {
        code: "sex_invalid",
        path: profilePath,
        section: "Profil",
        message: "Choisissez femme, homme ou non précisé.",
      },
      {
        code: "height_invalid",
        path: profilePath,
        section: "Profil",
        message:
          "Saisissez une taille de 0,5 à 2,5 m, ou de 1 ft 8 in à 8 ft 2 in.",
      },
      {
        code: "heart_rate_invalid",
        path: preferencesPath,
        section: "Fréquence cardiaque",
        message:
          "Verve n'a pas pu accepter ces réglages de fréquence cardiaque : un maximum de 100 à 240 bpm, une fréquence au repos de 30 à 120 bpm, et 5 bornes de zones croissantes, de 1 à 100 pour cent ou de 30 à 240 bpm.",
      },
    ])(
      "given the app in French, when the API answers $code, then the $section section says so in French",
      async ({ code, path, section: name, message }) => {
        const user = userEvent.setup();
        await startInLanguage("fr");
        await openPreferencesPage(noPreferences, "Préférences");
        server.use(http.patch(path, () => rejection({ status: 422, code })));
        const form = await section(name);

        await save(user, form, "Enregistrer");

        expect(await within(form).findByText(message)).toBeInTheDocument();
      },
    );
  });
});
