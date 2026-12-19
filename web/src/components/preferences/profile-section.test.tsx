import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";

import type { Preferences, Profile } from "@/api/generated";
import { stubBrowserLanguages } from "@/test/language";
import { answerHeartRate, noHeartRate } from "@/test/heart-rate";
import { fakePreferences, noPreferences } from "@/test/preferences";
import {
  openPreferencesPage,
  retype,
  save,
  section,
} from "@/test/preferences-page";
import { rejection } from "@/test/problem";
import { noProfile, profilePath } from "@/test/profile";
import { renderWithSession } from "@/test/render";
import { server } from "@/test/server";

/** The preferences of a user who chose the metric system. */
const metric: Preferences = { ...noPreferences, unitSystem: "metric" };

/** The preferences of a user who chose the imperial system. */
const imperial: Preferences = { ...noPreferences, unitSystem: "imperial" };

/** A profile whose values all come from Apple Health. */
const appleHealthProfile: Profile = {
  dateOfBirth: { value: "1989-04-12", origin: "apple_health" },
  sex: { value: "female", origin: "apple_health" },
  height: { value: 1.72, origin: "apple_health" },
};

/** A profile whose values the user set. */
const userProfile: Profile = {
  dateOfBirth: { value: "1990-05-01", origin: "user" },
  sex: { value: "male", origin: "user" },
  height: { value: 1.8, origin: "user" },
};

/** The note that marks a value of Apple Health. */
const fromAppleHealth = "From Apple Health.";

/** The note on the formulas for a user without a sex for them. */
const averageNote = "Formulas use the average of the female and male variants.";

/** The fields of the profile section of `form`, the height in cm. */
function metricFields(form: HTMLElement) {
  return {
    dateOfBirth: within(form).getByLabelText("Date of birth"),
    sex: within(form).getByRole("combobox", { name: "Sex" }),
    height: within(form).getByRole("textbox", { name: "Height (cm)" }),
  };
}

/** The fields of the height of `form` in feet and inches, and their group. */
function imperialHeight(form: HTMLElement) {
  const group = within(form).getByRole("group", { name: "Height" });
  return {
    group,
    feet: within(group).getByRole<HTMLInputElement>("textbox", {
      name: "Feet",
    }),
    inches: within(group).getByRole<HTMLInputElement>("textbox", {
      name: "Inches",
    }),
  };
}

/** Types `date`, as YYYY-MM-DD, into the date field `field`. */
async function typeDate(user: UserEvent, field: HTMLElement, date: string) {
  await user.clear(field);
  await user.type(field, date);
}

describe("profile section", () => {
  describe("saving", () => {
    it("given a user without a profile and metric units, when the user sets the date of birth, the sex and the height in cm and saves, then it sends them, the height in meters", async () => {
      const user = userEvent.setup();
      const { profileBodies } = await openPreferencesPage({
        preferences: metric,
      });
      const form = await section("Profile");
      const fields = metricFields(form);

      await typeDate(user, fields.dateOfBirth, "1990-05-01");
      await user.selectOptions(fields.sex, "Female");
      await retype(user, fields.height, "175.5");
      await save(user, form);

      expect(await within(form).findByRole("status")).toHaveTextContent(
        "Profile saved.",
      );
      expect(profileBodies).toEqual([
        { dateOfBirth: "1990-05-01", sex: "female", height: 1.755 },
      ]);
    });

    it("given a user without a profile and imperial units, when the user sets the height in feet and inches and saves, then it sends the height in meters", async () => {
      const user = userEvent.setup();
      const { profileBodies } = await openPreferencesPage({
        preferences: imperial,
      });
      const form = await section("Profile");
      const height = imperialHeight(form);

      await retype(user, height.feet, "5");
      await retype(user, height.inches, "9");
      await save(user, form);

      await within(form).findByRole("status");
      expect(profileBodies).toEqual([{ height: 1.7526 }]);
    });

    it("given a browser in the United States and no unit system, then the height is in feet and inches", async () => {
      stubBrowserLanguages(["en-US"]);
      await openPreferencesPage({ profile: appleHealthProfile });
      const form = await section("Profile");

      const height = imperialHeight(form);

      expect(height.feet).toHaveValue("5");
      expect(height.inches).toHaveValue("8");
    });

    it.each([
      {
        name: "metric",
        preferences: metric,
        text: "Enter a height from 50 cm to 250 cm.",
      },
      {
        name: "imperial",
        preferences: imperial,
        text: "Enter a height from 1 ft 8 in to 8 ft 2 in.",
      },
    ])(
      "given $name units and a height out of range, when the user saves, then the height says what it takes in the unit of the user, and nothing is sent",
      async ({ preferences, text }) => {
        const user = userEvent.setup();
        const { profileBodies } = await openPreferencesPage({ preferences });
        const form = await section("Profile");

        const field =
          preferences.unitSystem === "metric"
            ? metricFields(form).height
            : imperialHeight(form).feet;
        await retype(user, field, "300");
        await save(user, form);

        expect(field).toHaveAccessibleDescription(
          expect.stringContaining(text),
        );
        expect(field).toHaveAttribute("aria-invalid", "true");
        expect(profileBodies).toEqual([]);
      },
    );

    it("given a profile in cm, when the user saves feet and inches as the Height unit, then the height shows in feet and inches at once", async () => {
      const user = userEvent.setup();
      await openPreferencesPage({
        preferences: metric,
        profile: appleHealthProfile,
      });
      const display = await section("Display");
      const units = within(display).getByRole("group", { name: "Units" });

      await user.selectOptions(
        within(units).getByRole("combobox", { name: "Height" }),
        "ft and in",
      );
      await save(user, display);

      const form = await section("Profile");
      await waitFor(() => {
        expect(imperialHeight(form).feet).toHaveValue("5");
      });
      expect(imperialHeight(form).inches).toHaveValue("8");
    });

    it("given an edited date of birth and a height typed in cm, when the user saves feet and inches as the Height unit, then the edits stay, the height in feet and inches, and saving sends them", async () => {
      const user = userEvent.setup();
      const { profileBodies } = await openPreferencesPage({
        preferences: metric,
        profile: appleHealthProfile,
      });
      const form = await section("Profile");
      const fields = metricFields(form);
      await typeDate(user, fields.dateOfBirth, "1990-05-01");
      await retype(user, fields.height, "180");
      const display = await section("Display");

      await user.selectOptions(
        within(within(display).getByRole("group", { name: "Units" })).getByRole(
          "combobox",
          { name: "Height" },
        ),
        "ft and in",
      );
      await save(user, display);

      const profile = await section("Profile");
      await waitFor(() => {
        expect(imperialHeight(profile).inches).toHaveValue("11");
      });
      expect(imperialHeight(profile).feet).toHaveValue("5");
      expect(within(profile).getByLabelText("Date of birth")).toHaveValue(
        "1990-05-01",
      );
      expect(imperialHeight(profile).group).not.toHaveAccessibleDescription(
        fromAppleHealth,
      );

      await save(user, profile);

      await within(profile).findByRole("status");
      expect(profileBodies).toEqual([
        { dateOfBirth: "1990-05-01", height: 1.8034 },
      ]);
    });

    it("given a height of Apple Health and an edited sex, when the user saves feet and inches as the Height unit, then the height stays from Apple Health, and saving leaves it out", async () => {
      const user = userEvent.setup();
      const { profileBodies } = await openPreferencesPage({
        preferences: metric,
        profile: appleHealthProfile,
      });
      const form = await section("Profile");
      await user.selectOptions(metricFields(form).sex, "Male");
      const display = await section("Display");

      await user.selectOptions(
        within(within(display).getByRole("group", { name: "Units" })).getByRole(
          "combobox",
          { name: "Height" },
        ),
        "ft and in",
      );
      await save(user, display);

      const profile = await section("Profile");
      await waitFor(() => {
        expect(imperialHeight(profile).feet).toHaveValue("5");
      });
      expect(imperialHeight(profile).inches).toHaveValue("8");
      expect(imperialHeight(profile).group).toHaveAccessibleDescription(
        fromAppleHealth,
      );
      expect(
        within(profile).getByRole("combobox", { name: "Sex" }),
      ).toHaveValue("male");

      await save(user, profile);

      await within(profile).findByRole("status");
      expect(profileBodies).toEqual([{ sex: "male" }]);
    });
  });

  describe("Apple Health", () => {
    it.each([
      { name: "metric", preferences: metric, height: ["172"] },
      { name: "imperial", preferences: imperial, height: ["5", "8"] },
    ])(
      "given values of Apple Health and $name units, then each field shows its value, marked from Apple Health",
      async ({ preferences, height }) => {
        await openPreferencesPage({ preferences, profile: appleHealthProfile });
        const form = await section("Profile");

        const dateOfBirth = within(form).getByLabelText("Date of birth");
        const sex = within(form).getByRole("combobox", { name: "Sex" });
        expect(dateOfBirth).toHaveValue("1989-04-12");
        expect(dateOfBirth).toHaveAccessibleDescription(fromAppleHealth);
        expect(sex).toHaveDisplayValue("Female");
        expect(sex).toHaveAccessibleDescription(fromAppleHealth);
        if (preferences.unitSystem === "metric") {
          const field = metricFields(form).height;
          expect(field).toHaveValue(height[0]);
          expect(field).toHaveAccessibleDescription(fromAppleHealth);
        } else {
          const fields = imperialHeight(form);
          expect([fields.feet.value, fields.inches.value]).toEqual(height);
          expect(fields.group).toHaveAccessibleDescription(fromAppleHealth);
        }
      },
    );

    it("given values of the user, then none is marked from Apple Health", async () => {
      await openPreferencesPage({ preferences: metric, profile: userProfile });
      const form = await section("Profile");

      const fields = metricFields(form);

      expect(fields.dateOfBirth).toHaveValue("1990-05-01");
      expect(fields.sex).toHaveDisplayValue("Male");
      expect(fields.height).toHaveValue("180");
      expect(within(form).queryByText(fromAppleHealth)).not.toBeInTheDocument();
    });

    it("given values of Apple Health, when the user saves without changing them, then it sends none of them, so that they stay from Apple Health", async () => {
      const user = userEvent.setup();
      const { profileBodies } = await openPreferencesPage({
        preferences: metric,
        profile: appleHealthProfile,
      });
      const form = await section("Profile");

      await save(user, form);

      await within(form).findByRole("status");
      expect(profileBodies).toEqual([{}]);
      expect(metricFields(form).height).toHaveAccessibleDescription(
        fromAppleHealth,
      );
    });

    it("given a value of Apple Health, when the user changes it, then it is no longer marked, and saving sends it as a value of the user", async () => {
      const user = userEvent.setup();
      const { profileBodies } = await openPreferencesPage({
        preferences: metric,
        profile: appleHealthProfile,
      });
      const form = await section("Profile");
      const { height } = metricFields(form);

      await retype(user, height, "180");

      expect(height).not.toHaveAccessibleDescription(fromAppleHealth);

      await save(user, form);

      await within(form).findByRole("status");
      expect(profileBodies).toEqual([{ height: 1.8 }]);
      expect(height).toHaveValue("180");
      expect(height).not.toHaveAccessibleDescription(fromAppleHealth);
    });

    it("given values of the user, when the user clears them and saves, then it sends null for each, and the section shows the values of Apple Health that the answer holds, marked from Apple Health", async () => {
      const user = userEvent.setup();
      const { profileBodies } = await openPreferencesPage({
        preferences: metric,
        profile: userProfile,
        appleHealth: appleHealthProfile,
      });
      const form = await section("Profile");
      const fields = metricFields(form);

      await user.clear(fields.dateOfBirth);
      await user.selectOptions(fields.sex, "Unknown");
      await user.clear(fields.height);
      await save(user, form);

      await within(form).findByRole("status");
      expect(profileBodies).toEqual([
        { dateOfBirth: null, sex: null, height: null },
      ]);
      expect(fields.dateOfBirth).toHaveValue("1989-04-12");
      expect(fields.dateOfBirth).toHaveAccessibleDescription(fromAppleHealth);
      expect(fields.sex).toHaveDisplayValue("Female");
      expect(fields.sex).toHaveAccessibleDescription(fromAppleHealth);
      expect(fields.height).toHaveValue("172");
      expect(fields.height).toHaveAccessibleDescription(fromAppleHealth);
    });

    it("given a height of Apple Health and an edited date of birth, when the user saves French as the language, then the height stays from Apple Health, and saving the profile leaves it out", async () => {
      const user = userEvent.setup();
      const { profileBodies } = await openPreferencesPage({
        preferences: metric,
        profile: {
          ...appleHealthProfile,
          height: { value: 1.725, origin: "apple_health" },
        },
      });
      const form = await section("Profile");
      await typeDate(user, metricFields(form).dateOfBirth, "1990-05-01");
      const display = await section("Display");

      await user.selectOptions(
        within(display).getByRole("combobox", { name: "Language" }),
        "Français",
      );
      await save(user, display);

      const profile = await section("Profil");
      const height = within(profile).getByRole("textbox", {
        name: "Taille (cm)",
      });
      expect(height).toHaveAccessibleDescription("Valeur d'Apple Health.");

      await save(user, profile, "Enregistrer");

      await within(profile).findByRole("status");
      expect(profileBodies).toEqual([{ dateOfBirth: "1990-05-01" }]);
    });

    it("given a value of the user and none of Apple Health, when the user clears it and saves, then the field stays empty", async () => {
      const user = userEvent.setup();
      await openPreferencesPage({
        preferences: metric,
        profile: { ...noProfile, height: { value: 1.8, origin: "user" } },
      });
      const form = await section("Profile");
      const { height } = metricFields(form);

      await user.clear(height);
      await save(user, form);

      await within(form).findByRole("status");
      expect(height).toHaveValue("");
      expect(height).not.toHaveAccessibleDescription(fromAppleHealth);
    });
  });

  describe("sex", () => {
    it.each([
      {
        name: "not_specified",
        profile: {
          ...noProfile,
          sex: { value: "not_specified", origin: "user" },
        } satisfies Profile,
        shown: "Not specified",
      },
      { name: "unknown", profile: noProfile, shown: "Unknown" },
    ])(
      "given the sex $name, then the section says that formulas use the average of both variants",
      async ({ profile, shown }) => {
        await openPreferencesPage({ preferences: metric, profile });
        const form = await section("Profile");

        const { sex } = metricFields(form);

        expect(sex).toHaveDisplayValue(shown);
        expect(sex).toHaveAccessibleDescription(averageNote);
      },
    );

    it("given a sex, when the user chooses not specified, then the section says that formulas use the average of both variants", async () => {
      const user = userEvent.setup();
      await openPreferencesPage({ preferences: metric, profile: userProfile });
      const form = await section("Profile");
      const { sex } = metricFields(form);

      expect(within(form).queryByText(averageNote)).not.toBeInTheDocument();

      await user.selectOptions(sex, "Not specified");

      expect(sex).toHaveAccessibleDescription(averageNote);
    });
  });

  describe("errors", () => {
    it.each([
      {
        code: "date_of_birth_invalid",
        edit: (user: UserEvent, form: HTMLElement) =>
          typeDate(user, metricFields(form).dateOfBirth, "2020-01-01"),
        field: (form: HTMLElement) => metricFields(form).dateOfBirth,
        entered: "2020-01-01",
        message: "Enter a date of birth from January 1, 1900 to 13 years ago.",
      },
      {
        code: "sex_invalid",
        edit: (user: UserEvent, form: HTMLElement) =>
          user.selectOptions(metricFields(form).sex, "Male"),
        field: (form: HTMLElement) => metricFields(form).sex,
        entered: "Male",
        message: "Choose female, male or not specified.",
      },
      {
        code: "height_invalid",
        edit: (user: UserEvent, form: HTMLElement) =>
          retype(user, metricFields(form).height, "180"),
        field: (form: HTMLElement) => metricFields(form).height,
        entered: "180",
        message:
          "Enter a height from 0.5 to 2.5 m, or from 1 ft 8 in to 8 ft 2 in.",
      },
    ])(
      "given the profile section, when the API answers $code, then its message shows translated next to its field, which keeps what was entered",
      async ({ code, edit, field, entered, message }) => {
        const user = userEvent.setup();
        await openPreferencesPage({ preferences: metric });
        server.use(
          http.patch(profilePath, () => rejection({ status: 422, code })),
        );
        const form = await section("Profile");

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

    it("given the profile section, when the API answers an error about no field, then the section shows its translated message", async () => {
      const user = userEvent.setup();
      await openPreferencesPage({ preferences: metric });
      server.use(
        http.patch(profilePath, () =>
          rejection({ status: 422, code: "validation_failed" }),
        ),
      );
      const form = await section("Profile");

      await save(user, form);

      expect(await within(form).findByRole("alert")).toHaveTextContent(
        "Verve could not accept this request. Reload the page and try again.",
      );
    });

    it("given the profile does not load, then the Profile section says why, and the other sections still show", async () => {
      fakePreferences(metric);
      answerHeartRate(noHeartRate);
      server.use(
        http.get(profilePath, () =>
          rejection({ status: 500, code: "internal_error" }),
        ),
      );
      renderWithSession("/settings/preferences");

      const profile = await screen.findByRole("region", { name: "Profile" });
      expect(within(profile).getByRole("alert")).toHaveTextContent(
        "Something went wrong. Try again.",
      );
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(within(profile).queryByRole("form")).not.toBeInTheDocument();
      await section("Display");
      expect(screen.getAllByRole("form")).toHaveLength(4);
    });
  });
});
