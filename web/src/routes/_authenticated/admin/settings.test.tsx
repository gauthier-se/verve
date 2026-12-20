import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import type { InstanceSettings } from "@/api/generated";
import {
  adminSettingsPath,
  defaultLanguageOfAdmin,
  fakeInstanceSettings,
  generalSettings,
  publicURLMissing,
} from "@/test/instance-settings";
import { startInLanguage } from "@/test/language";
import { tabTo } from "@/test/preferences-page";
import { rejection } from "@/test/problem";
import { recordRequests } from "@/test/requests";
import { renderWithSession } from "@/test/render";
import { admin, server } from "@/test/server";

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

  // No variable sets the default language today (FR-14): here it stands for
  // any setting with a control that the environment sets.
  describe("environment", () => {
    it("given a default language that the environment sets once the page loaded, when the settings load again, then it shows read only and the group has nothing to save", async () => {
      const { queryClient } = await openSettingsPage();
      const form = await group();
      expect(defaultLanguage(form)).toBeInTheDocument();
      server.use(
        http.get(adminSettingsPath, () =>
          HttpResponse.json(
            generalSettings(undefined, {
              key: "default_language",
              value: "fr",
              origin: "environment",
              variable: "VERVE_DEFAULT_LANGUAGE",
            }),
          ),
        ),
      );

      await queryClient.refetchQueries();

      const field = await within(form).findByRole("textbox", {
        name: "Default language",
      });
      expect(field).toHaveValue("Français");
      expect(within(form).queryByRole("combobox")).not.toBeInTheDocument();
      expect(within(form).queryByRole("button")).not.toBeInTheDocument();
    });

    it("given a default language that the environment sets, then it shows read only with the name of its variable, and the group has nothing to save", async () => {
      await openSettingsPage(
        generalSettings(undefined, {
          key: "default_language",
          value: "fr",
          origin: "environment",
          variable: "VERVE_DEFAULT_LANGUAGE",
        }),
      );

      const form = await group();
      const field = within(form).getByRole("textbox", {
        name: "Default language",
      });

      expect(field).toHaveValue("Français");
      expect(field).toHaveAttribute("readonly");
      expect(field).toHaveAccessibleDescription(
        "Set by VERVE_DEFAULT_LANGUAGE. Change it in the configuration of the server, then restart Verve.",
      );
      expect(within(form).queryByRole("combobox")).not.toBeInTheDocument();
      expect(within(form).queryByRole("button")).not.toBeInTheDocument();
    });
  });

  describe("errors", () => {
    it.each([
      {
        status: 409,
        code: "setting_locked",
        message:
          "The configuration of the server sets this setting. Change it there, then restart Verve.",
      },
      {
        status: 422,
        code: "language_unsupported",
        message: "Verve does not support this language.",
      },
      {
        status: 500,
        code: "settings_unavailable",
        message: "Something went wrong. Try again.",
      },
    ])(
      "given the answer $code, when the admin saves the default language, then its message shows translated next to the field, which keeps the choice",
      async ({ status, code, message }) => {
        const user = userEvent.setup();
        await openSettingsPage();
        server.use(
          http.patch(adminSettingsPath, () => rejection({ status, code })),
        );
        const form = await group();

        await user.selectOptions(defaultLanguage(form), "Français");
        await save(user, form);

        await waitFor(() => {
          expect(defaultLanguage(form)).toHaveAccessibleDescription(message);
        });
        expect(defaultLanguage(form)).toBeInvalid();
        expect(defaultLanguage(form)).toHaveDisplayValue("Français");
        expect(within(form).queryByRole("status")).not.toBeInTheDocument();
      },
    );

    it("given an error of a save, when the admin changes the default language again, then the message goes away", async () => {
      const user = userEvent.setup();
      await openSettingsPage();
      server.use(
        http.patch(adminSettingsPath, () =>
          rejection({ status: 422, code: "language_unsupported" }),
        ),
      );
      const form = await group();
      await user.selectOptions(defaultLanguage(form), "Français");
      await save(user, form);
      await waitFor(() => {
        expect(defaultLanguage(form)).toBeInvalid();
      });

      await user.selectOptions(defaultLanguage(form), "English");

      expect(defaultLanguage(form)).toBeValid();
      expect(defaultLanguage(form)).not.toHaveAccessibleDescription();
    });

    it("given settings that do not load, then the page says why", async () => {
      server.use(
        http.get(adminSettingsPath, () =>
          rejection({ status: 500, code: "settings_unavailable" }),
        ),
      );
      renderWithSession("/admin/settings", admin);

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Something went wrong. Try again.",
      );
      expect(screen.queryByRole("form")).not.toBeInTheDocument();
    });
  });

  describe("keyboard", () => {
    it("given the keyboard only, when the admin tabs through the general group, then the public URL, the default language and the save button take the focus in order, labeled", async () => {
      const user = userEvent.setup();
      await openSettingsPage(generalSettings(publicURLMissing));
      const form = await group();
      const publicURL = within(form).getByRole("textbox", {
        name: "Public URL",
      });

      await tabTo(user, publicURL);
      await user.tab();
      expect(defaultLanguage(form)).toHaveFocus();
      await user.tab();
      expect(within(form).getByRole("button", { name: "Save" })).toHaveFocus();
    });

    it("given the keyboard only, when the admin chooses French and presses Enter on the save button, then the group saves it", async () => {
      const user = userEvent.setup();
      const { bodies } = await openSettingsPage();
      const form = await group();
      await tabTo(user, defaultLanguage(form));

      // jsdom does not change a select with the arrow keys, as browsers do.
      await user.selectOptions(defaultLanguage(form), "Français");
      await user.tab();
      await user.keyboard("{Enter}");

      expect(await within(form).findByRole("status")).toHaveTextContent(
        "Settings saved.",
      );
      expect(bodies).toEqual([{ default_language: "fr" }]);
    });
  });

  describe("translation", () => {
    it("given the app in French, then every text of the page is translated", async () => {
      const user = userEvent.setup();
      await startInLanguage("fr");
      await openSettingsPage(undefined, "Paramètres");

      const form = await group("Général");
      const publicURL = within(form).getByRole("textbox", {
        name: "URL publique",
      });
      expect(publicURL).toHaveAccessibleDescription(
        "Défini par VERVE_PUBLIC_URL. Modifiez-le dans la configuration du serveur, puis redémarrez Verve.",
      );
      const select = defaultLanguage(form, "Langue par défaut");
      expect(optionTexts(select)).toEqual([
        "English (par défaut)",
        "English",
        "Français",
      ]);

      await user.selectOptions(select, "Français");
      await save(user, form, "Enregistrer");

      expect(await within(form).findByRole("status")).toHaveTextContent(
        "Paramètres enregistrés.",
      );
    });

    it("given the app in French and no public URL, then the field reads as not set with the warning in French", async () => {
      await startInLanguage("fr");
      await openSettingsPage(generalSettings(publicURLMissing), "Paramètres");

      const form = await group("Général");
      const field = within(form).getByRole("textbox", {
        name: "URL publique",
      });

      expect(field).toHaveAttribute("placeholder", "Non défini");
      expect(field).toHaveAccessibleDescription(
        "VERVE_PUBLIC_URL n'est pas défini Les cookies sécurisés, OIDC et les liens absolus en dépendent. Définissez VERVE_PUBLIC_URL sur l'adresse à laquelle les utilisateurs accèdent à Verve, par exemple https://verve.example.com, puis redémarrez Verve.",
      );
    });

    it("given the app in French and a default language that the environment sets, then it reads in French", async () => {
      await startInLanguage("fr");
      await openSettingsPage(
        generalSettings(undefined, {
          key: "default_language",
          value: "en",
          origin: "environment",
          variable: "VERVE_DEFAULT_LANGUAGE",
        }),
        "Paramètres",
      );

      const form = await group("Général");
      const field = within(form).getByRole("textbox", {
        name: "Langue par défaut",
      });

      expect(field).toHaveValue("English");
      expect(field).toHaveAccessibleDescription(
        "Défini par VERVE_DEFAULT_LANGUAGE. Modifiez-le dans la configuration du serveur, puis redémarrez Verve.",
      );
    });

    it.each([
      {
        status: 409,
        code: "setting_locked",
        message:
          "La configuration du serveur définit ce paramètre. Modifiez-le dans cette configuration, puis redémarrez Verve.",
      },
      {
        status: 422,
        code: "language_unsupported",
        message: "Verve ne prend pas en charge cette langue.",
      },
    ])(
      "given the app in French and the answer $code, then its message is in French",
      async ({ status, code, message }) => {
        const user = userEvent.setup();
        await startInLanguage("fr");
        await openSettingsPage(undefined, "Paramètres");
        server.use(
          http.patch(adminSettingsPath, () => rejection({ status, code })),
        );
        const form = await group("Général");
        const select = defaultLanguage(form, "Langue par défaut");

        await user.selectOptions(select, "Français");
        await save(user, form, "Enregistrer");

        await waitFor(() => {
          expect(select).toHaveAccessibleDescription(message);
        });
      },
    );
  });
});
