import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type { InstanceSettings } from "@/api/generated";
import {
  defaultLanguageOfAdmin,
  fakeInstanceSettings,
  generalSettings,
  publicURLMissing,
} from "@/test/instance-settings";
import { recordRequests } from "@/test/requests";
import { renderWithSession } from "@/test/render";
import { admin } from "@/test/server";

/**
 * Opens the instance settings page of an instance with `settings`, once its
 * heading, `heading`, shows, and returns the bodies of the PATCH requests
 * that the page sends.
 */
async function openSettingsPage(
  settings: InstanceSettings = generalSettings(),
  heading = "Settings",
) {
  const bodies = fakeInstanceSettings(settings);
  const rendered = renderWithSession("/admin/settings", admin);
  await screen.findByRole("heading", { level: 1, name: heading });
  return { ...rendered, bodies };
}

/** The form of the group named `name`, once it shows. */
function group(name = "General") {
  return screen.findByRole("form", { name });
}

/** The select of the default language in `form`. */
function defaultLanguage(form: HTMLElement, name = "Default language") {
  return within(form).getByRole<HTMLSelectElement>("combobox", { name });
}

/** The texts of the options of `select`, in order. */
function optionTexts(select: HTMLSelectElement) {
  return [...select.options].map((option) => option.textContent);
}

/** Saves the group of `form` with its button, named `name`. */
async function save(user: UserEvent, form: HTMLElement, name = "Save") {
  await user.click(within(form).getByRole("button", { name }));
}

describe("instance settings page", () => {
  describe("public URL", () => {
    it("given VERVE_PUBLIC_URL, then the general group shows the public URL read only with the name of its variable", async () => {
      await openSettingsPage();

      const form = await group();
      const field = within(form).getByRole("textbox", { name: "Public URL" });

      expect(field).toHaveValue("https://verve.example.com");
      expect(field).toHaveAttribute("readonly");
      expect(field).toHaveAccessibleDescription(
        "Set by VERVE_PUBLIC_URL. Change it in the configuration of the server, then restart Verve.",
      );
    });

    it("given no public URL, then the general group shows a field that reads as not set with the warning public_url_missing next to it", async () => {
      await openSettingsPage(generalSettings(publicURLMissing));

      const form = await group();
      const field = within(form).getByRole("textbox", { name: "Public URL" });

      expect(field).toHaveValue("");
      expect(field).toHaveAttribute("placeholder", "Not set");
      expect(field).toHaveAttribute("readonly");
      expect(field).toHaveAccessibleDescription(
        "VERVE_PUBLIC_URL is not set Secure cookies, OIDC and absolute links depend on it. Set VERVE_PUBLIC_URL to the address users reach Verve at, such as https://verve.example.com, then restart Verve.",
      );
    });
  });

  describe("default language", () => {
    it("given the default language of the default, then a select offers English and French, English marked as the default", async () => {
      await openSettingsPage();

      const select = defaultLanguage(await group());

      expect(select).toHaveDisplayValue("English (default)");
      expect(optionTexts(select)).toEqual([
        "English (default)",
        "English",
        "Français",
      ]);
    });

    it.each([
      { value: "fr", shown: "Français" },
      { value: "en", shown: "English" },
    ])(
      "given $value as the default language of an admin, then the select shows $shown, not marked as the default",
      async ({ value, shown }) => {
        await openSettingsPage(
          generalSettings(undefined, defaultLanguageOfAdmin(value)),
        );

        expect(defaultLanguage(await group())).toHaveDisplayValue(shown);
      },
    );

    it("given the general group, when the admin chooses French and saves, then the group saves the default language on its own and says that it is saved", async () => {
      const user = userEvent.setup();
      const { bodies } = await openSettingsPage();
      const form = await group();

      await user.selectOptions(defaultLanguage(form), "Français");
      await save(user, form);

      expect(await within(form).findByRole("status")).toHaveTextContent(
        "Settings saved.",
      );
      expect(bodies).toEqual([{ default_language: "fr" }]);
      expect(defaultLanguage(form)).toHaveDisplayValue("Français");
    });

    it("given a default language of an admin, when the admin goes back to the default and saves, then the group saves null and the select shows the default", async () => {
      const user = userEvent.setup();
      const { bodies } = await openSettingsPage(
        generalSettings(undefined, defaultLanguageOfAdmin("fr")),
      );
      const form = await group();

      await user.selectOptions(defaultLanguage(form), "English (default)");
      await save(user, form);

      expect(await within(form).findByRole("status")).toHaveTextContent(
        "Settings saved.",
      );
      expect(bodies).toEqual([{ default_language: null }]);
      expect(defaultLanguage(form)).toHaveDisplayValue("English (default)");
    });

    it("given the general group, when the admin saves the default language, then the app reads the default language of the instance again", async () => {
      const user = userEvent.setup();
      await openSettingsPage();
      const form = await group();
      const requests = recordRequests();

      await user.selectOptions(defaultLanguage(form), "Français");
      await save(user, form);

      await waitFor(() => {
        expect(requests).toContain("/api/v1/meta");
      });
    });
  });
});
