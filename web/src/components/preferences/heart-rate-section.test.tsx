import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";

import type { EffectiveHeartRate, HeartRate } from "@/api/generated";
import { estimatedHeartRate, noHeartRate } from "@/test/heart-rate";
import { noPreferences } from "@/test/preferences";
import {
  openPreferencesPage,
  retype,
  save,
  section,
} from "@/test/preferences-page";
import { rejection } from "@/test/problem";
import { server } from "@/test/server";
import { preferencesPath } from "@/test/timezone";

/** The effective values of a user with a manual maximum and resting heart rate. */
const manualHeartRate: EffectiveHeartRate = {
  maxHeartRate: { value: 190, origin: "manual" },
  restingHeartRate: { value: 55, origin: "manual" },
  zoneMethod: "karvonen",
  zones: [123, 137, 151, 164, 178],
  suggestedMaxHeartRate: null,
};

/** Heart rate settings that the user chose, the bounds in percent. */
const karvonenSettings: HeartRate = {
  maxHeartRate: 190,
  restingHeartRate: 55,
  zoneMethod: "karvonen",
  zoneBounds: [55, 65, 75, 85, 92],
};

/** Heart rate settings with custom bounds in bpm. */
const customSettings: HeartRate = {
  maxHeartRate: null,
  restingHeartRate: null,
  zoneMethod: "custom",
  zoneBounds: [110, 130, 145, 160, 175],
};

/** The settings that the defaults give, as the section sends them. */
const defaultSettings: HeartRate = {
  maxHeartRate: null,
  restingHeartRate: null,
  zoneMethod: null,
  zoneBounds: null,
};

/** Opens the preferences page with the heart rate `settings`. */
function openWithSettings(
  settings: HeartRate,
  heartRate: [EffectiveHeartRate, ...EffectiveHeartRate[]] = [
    estimatedHeartRate,
  ],
) {
  return openPreferencesPage({
    preferences: { ...noPreferences, heartRate: settings },
    heartRate,
  });
}

/** The fields of the heart rate section of `form`. */
function fields(form: HTMLElement) {
  return {
    max: within(form).getByRole("textbox", {
      name: "Manual maximum heart rate (bpm)",
    }),
    resting: within(form).getByRole("textbox", {
      name: "Manual resting heart rate (bpm)",
    }),
    method: within(form).getByRole("combobox", { name: "Zone method" }),
  };
}

/** The group of the zone bounds of `form`, in `unit`, and its 5 fields. */
function bounds(form: HTMLElement, unit: "%" | "bpm") {
  const group = within(form).getByRole("group", {
    name: `Zone lower bounds (${unit})`,
  });
  return {
    group,
    zones: [1, 2, 3, 4, 5].map((zone) =>
      within(group).getByRole<HTMLInputElement>("textbox", {
        name: `Zone ${String(zone)}`,
      }),
    ),
  };
}

/** The values of the zone bounds of `form` in `unit`. */
function boundValues(form: HTMLElement, unit: "%" | "bpm") {
  return bounds(form, unit).zones.map((zone) => zone.value);
}

/** Types `values` into the zone bounds of `form` in `unit`. */
async function typeBounds(
  user: UserEvent,
  form: HTMLElement,
  unit: "%" | "bpm",
  values: string[],
) {
  const { zones } = bounds(form, unit);
  for (const [index, zone] of zones.entries()) {
    await retype(user, zone, values[index] ?? "");
  }
}

/** The effective value that `form` shows for `term`. */
function effective(form: HTMLElement, term: string) {
  return within(form).getByText(term, { selector: "dt" }).nextElementSibling
    ?.textContent;
}

/** The zones that `form` shows, one text per zone. */
function shownZones(form: HTMLElement) {
  return within(within(form).getByRole("list", { name: "Heart rate zones" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent);
}

describe("heart rate section", () => {
  describe("effective values", () => {
    it.each([
      {
        name: "an estimated maximum and a median resting heart rate",
        heartRate: estimatedHeartRate,
        max: "177 bpm, estimated from your age",
        resting: "52 bpm, median of the last 30 days",
        zones: [
          "Zone 1: from 89 bpm",
          "Zone 2: from 106 bpm",
          "Zone 3: from 124 bpm",
          "Zone 4: from 142 bpm",
          "Zone 5: from 159 bpm",
        ],
      },
      {
        name: "manual values",
        heartRate: manualHeartRate,
        max: "190 bpm, entered manually",
        resting: "55 bpm, entered manually",
        zones: [
          "Zone 1: from 123 bpm",
          "Zone 2: from 137 bpm",
          "Zone 3: from 151 bpm",
          "Zone 4: from 164 bpm",
          "Zone 5: from 178 bpm",
        ],
      },
    ])(
      "given $name, then the section shows the maximum and the resting heart rate with their origin, and the lower bound of each of the 5 zones in bpm",
      async ({ heartRate, max, resting, zones }) => {
        await openPreferencesPage({ heartRate: [heartRate] });
        const form = await section("Heart rate");

        await waitFor(() => {
          expect(effective(form, "Maximum heart rate")).toBe(max);
        });
        expect(effective(form, "Resting heart rate")).toBe(resting);
        expect(shownZones(form)).toEqual(zones);
        expect(
          within(form).queryByRole("button", { name: /as the maximum$/ }),
        ).not.toBeInTheDocument();
      },
    );

    it("given the Karvonen method without a resting heart rate, then the resting heart rate is unknown, and the section says that the zones need one", async () => {
      await openPreferencesPage({
        heartRate: [
          {
            ...estimatedHeartRate,
            restingHeartRate: null,
            zoneMethod: "karvonen",
            zones: null,
          },
        ],
      });
      const form = await section("Heart rate");

      await waitFor(() => {
        expect(effective(form, "Resting heart rate")).toBe(
          "Unknown: no resting heart rate in the last 30 days",
        );
      });
      expect(
        within(form).getByText(
          "The Karvonen method needs a resting heart rate: enter one, or import resting heart rate data.",
        ),
      ).toBeInTheDocument();
      expect(
        within(form).queryByRole("list", { name: "Heart rate zones" }),
      ).not.toBeInTheDocument();
    });

    it("given no maximum, then the section asks for a date of birth or a manual value, and links to the Profile section", async () => {
      await openPreferencesPage({ heartRate: [noHeartRate] });
      const form = await section("Heart rate");

      expect(
        await within(form).findByText(
          "Verve does not know your maximum heart rate, which the zones need. Enter a date of birth in your profile, or a manual maximum.",
        ),
      ).toBeInTheDocument();
      expect(effective(form, "Maximum heart rate")).toBe("Unknown");
      expect(
        within(form).getByRole("link", { name: "Go to the profile" }),
      ).toHaveAttribute("href", "/settings/preferences#profile");
      expect(screen.getByRole("region", { name: "Profile" })).toHaveAttribute(
        "id",
        "profile",
      );
      expect(
        within(form).queryByRole("list", { name: "Heart rate zones" }),
      ).not.toBeInTheDocument();
    });

    it("given a suggested maximum, when the user copies it, then the manual maximum holds it, which saving sends", async () => {
      const user = userEvent.setup();
      const { bodies } = await openPreferencesPage({
        heartRate: [{ ...estimatedHeartRate, suggestedMaxHeartRate: 191 }],
      });
      const form = await section("Heart rate");

      expect(
        await within(form).findByText(
          "Your highest daily heart rate of the last 12 months is 191 bpm.",
        ),
      ).toBeInTheDocument();
      await user.click(
        within(form).getByRole("button", {
          name: "Use 191 bpm as the maximum",
        }),
      );

      const { max } = fields(form);
      expect(max).toHaveValue("191");
      expect(max).toHaveFocus();
      expect(bodies).toEqual([]);

      await save(user, form);

      await within(form).findByRole("status");
      expect(bodies).toEqual([
        { heartRate: { ...defaultSettings, maxHeartRate: 191 } },
      ]);
    });
  });

  describe("settings", () => {
    it("given a user without heart rate settings, then the manual values are empty, and the method and the bounds show their defaults, marked as the default", async () => {
      await openPreferencesPage();
      const form = await section("Heart rate");

      const { max, resting, method } = fields(form);

      expect(max).toHaveValue("");
      expect(max).toHaveAccessibleDescription(
        "Leave empty to estimate it from your age.",
      );
      expect(resting).toHaveValue("");
      expect(resting).toHaveAccessibleDescription(
        "Leave empty to use the median of the last 30 days.",
      );
      expect(method).toHaveDisplayValue("Percent of maximum (default)");
      expect(boundValues(form, "%")).toEqual(["50", "60", "70", "80", "90"]);
      expect(bounds(form, "%").group).toHaveAccessibleDescription(
        "Default value.",
      );
    });

    it("given the heart rate section, when the user sets the manual values, the method and the bounds in percent and saves, then it sends heartRate as a whole object", async () => {
      const user = userEvent.setup();
      const { bodies } = await openPreferencesPage();
      const form = await section("Heart rate");
      const { max, resting, method } = fields(form);

      await user.type(max, "190");
      await user.type(resting, "55");
      await user.selectOptions(
        method,
        "Percent of heart rate reserve (Karvonen)",
      );
      await retype(user, bounds(form, "%").zones[0] as HTMLElement, "55");
      await save(user, form);

      expect(await within(form).findByRole("status")).toHaveTextContent(
        "Heart rate settings saved.",
      );
      expect(bodies).toEqual([
        {
          heartRate: {
            maxHeartRate: 190,
            restingHeartRate: 55,
            zoneMethod: "karvonen",
            zoneBounds: [55, 60, 70, 80, 90],
          },
        },
      ]);
    });

    it("given heart rate settings, when the user goes back to the default of each and saves, then it sends null for each", async () => {
      const user = userEvent.setup();
      const { bodies } = await openWithSettings(karvonenSettings);
      const form = await section("Heart rate");
      const { max, resting, method } = fields(form);

      expect(max).toHaveValue("190");
      expect(resting).toHaveValue("55");
      expect(method).toHaveDisplayValue(
        "Percent of heart rate reserve (Karvonen)",
      );
      expect(boundValues(form, "%")).toEqual(["55", "65", "75", "85", "92"]);

      await user.clear(max);
      await user.clear(resting);
      await user.selectOptions(method, "Percent of maximum (default)");
      await user.click(
        within(form).getByRole("button", {
          name: "Use the default for Zone lower bounds (%)",
        }),
      );
      await save(user, form);

      await within(form).findByRole("status");
      expect(boundValues(form, "%")).toEqual(["50", "60", "70", "80", "90"]);
      expect(bodies).toEqual([{ heartRate: defaultSettings }]);
    });

    it("given bounds in percent, when the user switches to custom, then the bounds ask for bpm rather than keeping the percents, and saving sends them in bpm", async () => {
      const user = userEvent.setup();
      const { bodies } = await openWithSettings(karvonenSettings);
      const form = await section("Heart rate");

      await user.selectOptions(fields(form).method, "Custom, in bpm");

      expect(boundValues(form, "bpm")).toEqual(["", "", "", "", ""]);
      expect(bounds(form, "bpm").group).not.toHaveAccessibleDescription(
        "Default value.",
      );

      await save(user, form);

      expect(bounds(form, "bpm").group).toHaveAccessibleDescription(
        "Enter 5 whole numbers that increase, from 30 to 240.",
      );
      expect(bodies).toEqual([]);

      await typeBounds(user, form, "bpm", ["110", "130", "145", "160", "175"]);
      await save(user, form);

      await within(form).findByRole("status");
      expect(bodies).toEqual([
        {
          heartRate: {
            maxHeartRate: 190,
            restingHeartRate: 55,
            zoneMethod: "custom",
            zoneBounds: [110, 130, 145, 160, 175],
          },
        },
      ]);
    });

    it("given custom bounds, when the user switches to a method in percent, then the bounds go back to their default in percent", async () => {
      const user = userEvent.setup();
      const { bodies } = await openWithSettings(customSettings);
      const form = await section("Heart rate");

      expect(boundValues(form, "bpm")).toEqual([
        "110",
        "130",
        "145",
        "160",
        "175",
      ]);

      await user.selectOptions(fields(form).method, "Percent of maximum");

      expect(boundValues(form, "%")).toEqual(["50", "60", "70", "80", "90"]);
      expect(bounds(form, "%").group).toHaveAccessibleDescription(
        "Default value.",
      );

      await save(user, form);

      await within(form).findByRole("status");
      expect(bodies).toEqual([
        {
          heartRate: {
            ...defaultSettings,
            zoneMethod: "percent_max",
          },
        },
      ]);
    });

    it.each([
      {
        name: "a maximum of 250 bpm",
        edit: (user: UserEvent, form: HTMLElement) =>
          user.type(fields(form).max, "250"),
        field: (form: HTMLElement) => fields(form).max,
        message: "Enter a whole number from 100 to 240.",
      },
      {
        name: "a resting heart rate of 20 bpm",
        edit: (user: UserEvent, form: HTMLElement) =>
          user.type(fields(form).resting, "20"),
        field: (form: HTMLElement) => fields(form).resting,
        message: "Enter a whole number from 30 to 120.",
      },
      {
        name: "bounds that do not increase",
        edit: (user: UserEvent, form: HTMLElement) =>
          typeBounds(user, form, "%", ["50", "60", "60", "80", "90"]),
        field: (form: HTMLElement) => bounds(form, "%").group,
        message: "Enter 5 whole numbers that increase, from 1 to 100.",
      },
    ])(
      "given $name, when the user saves, then the field says what it takes, and nothing is sent",
      async ({ edit, field, message }) => {
        const user = userEvent.setup();
        const { bodies } = await openPreferencesPage();
        const form = await section("Heart rate");

        await edit(user, form);
        await save(user, form);

        expect(field(form)).toHaveAccessibleDescription(
          expect.stringContaining(message),
        );
        expect(bodies).toEqual([]);
      },
    );
  });

  describe("refresh", () => {
    it("given the heart rate section, when the user saves, then the effective values refresh", async () => {
      const user = userEvent.setup();
      await openPreferencesPage({
        heartRate: [estimatedHeartRate, manualHeartRate],
      });
      const form = await section("Heart rate");
      await waitFor(() => {
        expect(effective(form, "Maximum heart rate")).toBe(
          "177 bpm, estimated from your age",
        );
      });

      await user.type(fields(form).max, "190");
      await save(user, form);

      await waitFor(() => {
        expect(effective(form, "Maximum heart rate")).toBe(
          "190 bpm, entered manually",
        );
      });
    });

    it("given the profile section, when the user saves a date of birth, then the effective values refresh", async () => {
      const user = userEvent.setup();
      await openPreferencesPage({
        heartRate: [noHeartRate, estimatedHeartRate],
      });
      const form = await section("Heart rate");
      await waitFor(() => {
        expect(effective(form, "Maximum heart rate")).toBe("Unknown");
      });
      const profile = await section("Profile");

      await user.type(
        within(profile).getByLabelText("Date of birth"),
        "1980-03-01",
      );
      await save(user, profile);

      await waitFor(() => {
        expect(effective(form, "Maximum heart rate")).toBe(
          "177 bpm, estimated from your age",
        );
      });
    });
  });

  describe("errors", () => {
    it("given the heart rate section, when the API answers heart_rate_invalid, then its message shows translated in the section, which keeps what was entered", async () => {
      const user = userEvent.setup();
      await openPreferencesPage();
      server.use(
        http.patch(preferencesPath, () =>
          rejection({ status: 422, code: "heart_rate_invalid" }),
        ),
      );
      const form = await section("Heart rate");

      await user.type(fields(form).max, "190");
      await save(user, form);

      expect(await within(form).findByRole("alert")).toHaveTextContent(
        "Verve could not accept these heart rate settings: a maximum from 100 to 240 bpm, a resting heart rate from 30 to 120 bpm, and 5 zone bounds that increase, from 1 to 100 percent or from 30 to 240 bpm.",
      );
      expect(fields(form).max).toHaveValue("190");
    });
  });
});
