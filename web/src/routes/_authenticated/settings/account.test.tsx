import type { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { http } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CurrentUser } from "@/api/generated";
import { getCurrentUserQueryKey } from "@/api/generated/@tanstack/react-query.gen";
import { initI18n } from "@/i18n";
import {
  acceptAccountDeletion,
  acceptPasswordChange,
  accountPath,
  passwordPath,
} from "@/test/account";
import { rejection } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { admin, fakeAuth, member, server } from "@/test/server";
import {
  acceptPreferences,
  preferencesPath,
  stubBrowserTimezone,
} from "@/test/timezone";
import { dashboardToken, fakeTokens } from "@/test/tokens";

/** Opens the account page for `account`, once it shows its heading. */
async function openAccountPage(account: CurrentUser = member) {
  server.use(...fakeAuth({ user: account, signedIn: true }));
  const rendered = renderRoute("/settings/account");
  await screen.findByRole("heading", { level: 1, name: "Account" });
  return rendered;
}

/** The terms of the details of the account, each with its value. */
function accountDetails() {
  const terms = screen.getAllByRole("term").map((term) => term.textContent);
  const values = screen
    .getAllByRole("definition")
    .map((value) => value.textContent);
  return terms.map((term, i) => [term, values[i]]);
}

interface PasswordChange {
  current: string;
  password: string;
  confirmation: string;
}

/** Fills in the password form and submits it, then returns the form. */
async function changePassword(
  user: UserEvent,
  { current, password, confirmation }: PasswordChange,
) {
  const form = screen.getByRole("form", { name: "Password" });
  await user.type(within(form).getByLabelText("Current password"), current);
  await user.type(within(form).getByLabelText("New password"), password);
  await user.type(
    within(form).getByLabelText("Confirm new password"),
    confirmation,
  );
  await user.click(
    within(form).getByRole("button", { name: "Change password" }),
  );
  return form;
}

/** Replaces the timezone of the timezone form with `timezone` and saves it. */
async function saveTimezone(user: UserEvent, timezone: string) {
  const form = screen.getByRole("form", { name: "Timezone" });
  const field = within(form).getByRole("textbox", { name: "Timezone" });
  await user.clear(field);
  await user.type(field, timezone);
  await user.click(within(form).getByRole("button", { name: "Save" }));
  return form;
}

/** Opens the deletion dialog of the account with a click. */
async function openDeletionDialog(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Delete account" }));
  return screen.findByRole("alertdialog", { name: "Delete your account?" });
}

/** Enters `password` in the deletion dialog and confirms the deletion. */
async function confirmDeletion(
  user: UserEvent,
  dialog: HTMLElement,
  password: string,
) {
  await user.type(within(dialog).getByLabelText("Password"), password);
  await user.click(
    within(dialog).getByRole("button", { name: "Delete account" }),
  );
}

/** Moves the focus with Tab until it reaches `target`. */
async function tabTo(user: UserEvent, target: HTMLElement) {
  for (let i = 0; i < 30 && document.activeElement !== target; i++) {
    await user.tab();
  }
  expect(target).toHaveFocus();
}

/** Everything that the mutation cache of the app holds. */
function mutationCacheContents(queryClient: QueryClient) {
  return JSON.stringify(
    queryClient
      .getMutationCache()
      .getAll()
      .map((mutation) => mutation.state),
  );
}

/** A change whose two new passwords match. */
const validChange: PasswordChange = {
  current: "correct horse battery staple",
  password: "a new and longer passphrase",
  confirmation: "a new and longer passphrase",
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("account page", () => {
  describe("details", () => {
    it.each([
      {
        name: "a member with an email",
        account: member,
        details: [
          ["Username", "alice"],
          ["Email", "alice@example.com"],
          ["Role", "Member"],
        ],
      },
      {
        name: "an admin without an email",
        account: admin,
        details: [
          ["Username", "admin"],
          ["Role", "Admin"],
        ],
      },
    ])(
      "given the account page of $name, then it shows the username, the email when there is one, and the translated role",
      async ({ account, details }) => {
        await openAccountPage(account);

        expect(accountDetails()).toEqual(details);
      },
    );
  });

  describe("password", () => {
    it("given the password form, when the two new passwords differ, then it says so and sends nothing", async () => {
      const user = userEvent.setup();
      const bodies = acceptPasswordChange();
      await openAccountPage();

      const form = await changePassword(user, {
        ...validChange,
        confirmation: "a different passphrase",
      });

      const confirmation = within(form).getByLabelText("Confirm new password");
      expect(confirmation).toHaveAttribute("aria-invalid", "true");
      expect(confirmation).toHaveAccessibleDescription(
        "The passwords do not match.",
      );
      expect(bodies).toEqual([]);
    });

    it("given empty fields, when the form is submitted, then each field says that it is required and nothing is sent", async () => {
      const user = userEvent.setup();
      const bodies = acceptPasswordChange();
      await openAccountPage();
      const form = screen.getByRole("form", { name: "Password" });

      await user.click(
        within(form).getByRole("button", { name: "Change password" }),
      );

      expect(
        within(form).getByLabelText("Current password"),
      ).toHaveAccessibleDescription("Enter your current password.");
      expect(
        within(form).getByLabelText("New password"),
      ).toHaveAccessibleDescription("Enter a new password.");
      expect(bodies).toEqual([]);
    });

    it.each([
      {
        status: 403,
        code: "invalid_credentials",
        message: "The username, email or password is incorrect.",
      },
      {
        status: 422,
        code: "password_too_short",
        message: "Use at least 12 characters for the password.",
      },
      {
        status: 422,
        code: "password_too_long",
        message: "Use at most 128 characters for the password.",
      },
      {
        status: 422,
        code: "password_too_common",
        message: "This password is too common. Choose another one.",
      },
      {
        status: 429,
        code: "rate_limited",
        retryAfter: 90,
        message: "Too many attempts. Try again in 1m 30s.",
      },
    ])(
      "given the password form, when the API answers $code, then the form shows its translated message",
      async ({ message, ...problem }) => {
        const user = userEvent.setup();
        server.use(http.post(passwordPath, () => rejection(problem)));
        await openAccountPage();

        const form = await changePassword(user, validChange);

        expect(await within(form).findByRole("alert")).toHaveTextContent(
          message,
        );
        expect(within(form).getByLabelText("Current password")).toHaveValue(
          validChange.current,
        );
      },
    );

    it("given the password form, when the change succeeds, then the form empties and says that the password changed and that the other sessions were signed out", async () => {
      const user = userEvent.setup();
      const bodies = acceptPasswordChange();
      await openAccountPage();

      const form = await changePassword(user, validChange);

      expect(await within(form).findByRole("status")).toHaveTextContent(
        "Your password changed. Your other sessions were signed out.",
      );
      expect(bodies).toEqual([
        {
          currentPassword: validChange.current,
          newPassword: validChange.password,
        },
      ]);
      expect(within(form).getByLabelText("Current password")).toHaveValue("");
      expect(within(form).getByLabelText("New password")).toHaveValue("");
      expect(within(form).getByLabelText("Confirm new password")).toHaveValue(
        "",
      );
    });
  });

  describe("timezone", () => {
    it("given a user with a timezone, then the field holds it, with a note that a change recomputes the hourly and daily values", async () => {
      stubBrowserTimezone("Asia/Tokyo");
      await openAccountPage({ ...member, timezone: "Europe/Paris" });

      const form = screen.getByRole("form", { name: "Timezone" });
      expect(
        within(form).getByRole("textbox", { name: "Timezone" }),
      ).toHaveValue("Europe/Paris");
      expect(form).toHaveTextContent(
        "Changing it recomputes your hourly and daily values in the background.",
      );
    });

    it("given a user without a timezone, then the field holds the zone of the browser", async () => {
      const user = userEvent.setup();
      stubBrowserTimezone("Asia/Tokyo");
      server.use(
        ...fakeAuth({ user: { ...member, timezone: null }, signedIn: true }),
      );
      renderRoute("/settings/account");
      // The first-login dialog asks for the timezone too: put it off.
      await screen.findByRole("dialog", { name: "Confirm your timezone" });
      await user.keyboard("{Escape}");
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });

      const form = screen.getByRole("form", { name: "Timezone" });
      expect(
        within(form).getByRole("textbox", { name: "Timezone" }),
      ).toHaveValue("Asia/Tokyo");
    });

    it("given the timezone part, when the user saves a zone, then the app stores it, says that it is saved and shows the dates of every page in the new zone", async () => {
      const user = userEvent.setup();
      const bodies = acceptPreferences();
      // Created on October 2 in Paris, and still on October 1 in New York.
      fakeTokens([{ ...dashboardToken, createdAt: "2026-10-01T23:30:00Z" }]);
      await openAccountPage({ ...member, timezone: "Europe/Paris" });

      const form = await saveTimezone(user, "America/New_York");

      expect(await within(form).findByRole("status")).toHaveTextContent(
        "Timezone saved.",
      );
      expect(bodies).toEqual([{ timezone: "America/New_York" }]);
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

    it("given a saved timezone, when the user edits the field again, then the form no longer says that it is saved", async () => {
      const user = userEvent.setup();
      acceptPreferences();
      await openAccountPage();
      const form = await saveTimezone(user, "America/New_York");
      await within(form).findByRole("status");

      await user.type(
        within(form).getByRole("textbox", { name: "Timezone" }),
        "x",
      );

      expect(within(form).queryByRole("status")).not.toBeInTheDocument();
    });

    it("given the timezone part, when the API answers timezone_invalid, then the form shows its translated message", async () => {
      const user = userEvent.setup();
      server.use(
        http.patch(preferencesPath, () =>
          rejection({ status: 422, code: "timezone_invalid" }),
        ),
      );
      await openAccountPage();

      const form = await saveTimezone(user, "Mars/Olympus_Mons");

      expect(await within(form).findByRole("alert")).toHaveTextContent(
        "Verve does not know this timezone. Enter a name such as Europe/Paris.",
      );
    });

    it("given an empty field, when the user saves it, then the field says that it is required and nothing is sent", async () => {
      const user = userEvent.setup();
      const bodies = acceptPreferences();
      await openAccountPage();
      const form = screen.getByRole("form", { name: "Timezone" });
      const field = within(form).getByRole("textbox", { name: "Timezone" });

      await user.clear(field);
      await user.click(within(form).getByRole("button", { name: "Save" }));

      expect(field).toHaveAttribute("aria-invalid", "true");
      expect(field).toHaveAccessibleDescription("Enter a timezone.");
      expect(bodies).toEqual([]);
    });
  });

  describe("deletion", () => {
    it("given the delete action, when the user opens it, then a dialog says what will be removed and asks the password", async () => {
      const user = userEvent.setup();
      await openAccountPage();

      const dialog = await openDeletionDialog(user);

      expect(dialog).toHaveAccessibleDescription(
        "Every sample, workout, route, import, source, token and session of your account will be removed. This cannot be undone.",
      );
      const password = within(dialog).getByLabelText("Password");
      expect(password).toHaveAttribute("type", "password");
      expect(password).toHaveAttribute("autocomplete", "current-password");
    });

    it("given the deletion dialog, when the password is empty, then the field says that it is required and nothing is sent", async () => {
      const user = userEvent.setup();
      const bodies = acceptAccountDeletion();
      await openAccountPage();
      const dialog = await openDeletionDialog(user);

      await user.click(
        within(dialog).getByRole("button", { name: "Delete account" }),
      );

      expect(
        within(dialog).getByLabelText("Password"),
      ).toHaveAccessibleDescription("Enter your password.");
      expect(bodies).toEqual([]);
    });

    it.each([
      {
        status: 403,
        code: "invalid_credentials",
        message: "The username, email or password is incorrect.",
      },
      {
        status: 409,
        code: "last_admin",
        message:
          "This is the last active admin of Verve. Make another account an admin first.",
      },
      {
        status: 429,
        code: "rate_limited",
        retryAfter: 90,
        message: "Too many attempts. Try again in 1m 30s.",
      },
    ])(
      "given the deletion dialog, when the API answers $code, then the dialog stays open with its translated message",
      async ({ message, ...problem }) => {
        const user = userEvent.setup();
        server.use(http.delete(accountPath, () => rejection(problem)));
        const { router } = await openAccountPage(admin);
        const dialog = await openDeletionDialog(user);

        await confirmDeletion(user, dialog, "not the password");

        expect(await within(dialog).findByRole("alert")).toHaveTextContent(
          message,
        );
        expect(dialog).toBeInTheDocument();
        expect(router.state.location.pathname).toBe("/settings/account");
      },
    );

    it("given the deletion dialog, when the API answers 202, then the app clears the data it cached for the account and goes to the login page, which says that the account is being deleted", async () => {
      const user = userEvent.setup();
      const bodies = acceptAccountDeletion();
      const { queryClient, router } = await openAccountPage();
      const cachedKey = ["data of the account"];
      queryClient.setQueryData(cachedKey, "health data");
      const dialog = await openDeletionDialog(user);

      await confirmDeletion(user, dialog, "correct horse battery staple");

      expect(
        await screen.findByRole("heading", { level: 1, name: "Log in" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent(
        "Your account is being deleted, with all its data.",
      );
      expect(bodies).toEqual([{ password: "correct horse battery staple" }]);
      expect(router.state.location.pathname).toBe("/login");
      expect(queryClient.getQueryData(cachedKey)).toBeUndefined();
      expect(
        queryClient.getQueryData(getCurrentUserQueryKey()),
      ).toBeUndefined();
    });
  });

  describe("passwords in memory", () => {
    it("given a password change, when the user leaves the account page, then the passwords leave the mutation cache", async () => {
      const user = userEvent.setup();
      acceptPasswordChange();
      fakeTokens();
      const { queryClient } = await openAccountPage();
      const form = await changePassword(user, validChange);
      await within(form).findByRole("status");

      const navigation = screen.getByRole("navigation", { name: "Settings" });
      await user.click(
        within(navigation).getByRole("link", { name: "API tokens" }),
      );
      await screen.findByRole("heading", { level: 1, name: "API tokens" });

      await waitFor(() => {
        expect(mutationCacheContents(queryClient)).not.toContain(
          validChange.current,
        );
      });
      expect(mutationCacheContents(queryClient)).not.toContain(
        validChange.password,
      );
    });

    it("given a deletion that failed, when the user closes the dialog, then the password leaves the mutation cache", async () => {
      const user = userEvent.setup();
      server.use(
        http.delete(accountPath, () =>
          rejection({ status: 403, code: "invalid_credentials" }),
        ),
      );
      const { queryClient } = await openAccountPage();
      const dialog = await openDeletionDialog(user);
      await confirmDeletion(user, dialog, "a mistyped password");
      await within(dialog).findByRole("alert");

      await user.keyboard("{Escape}");

      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      await waitFor(() => {
        expect(mutationCacheContents(queryClient)).not.toContain(
          "a mistyped password",
        );
      });
    });
  });

  describe("keyboard", () => {
    it("given the keyboard only, when the user changes the password, then the form submits with Enter", async () => {
      const user = userEvent.setup();
      const bodies = acceptPasswordChange();
      await openAccountPage();
      const form = screen.getByRole("form", { name: "Password" });

      await tabTo(user, within(form).getByLabelText("Current password"));
      await user.keyboard(validChange.current);
      await user.tab();
      expect(within(form).getByLabelText("New password")).toHaveFocus();
      await user.keyboard(validChange.password);
      await user.tab();
      expect(within(form).getByLabelText("Confirm new password")).toHaveFocus();
      await user.keyboard(`${validChange.confirmation}{Enter}`);

      expect(await within(form).findByRole("status")).toHaveTextContent(
        "Your password changed.",
      );
      expect(bodies).toHaveLength(1);
    });

    it("given the keyboard only, when the user saves a timezone, then the form submits with Enter", async () => {
      const user = userEvent.setup();
      const bodies = acceptPreferences();
      await openAccountPage();
      const form = screen.getByRole("form", { name: "Timezone" });

      await tabTo(
        user,
        within(form).getByRole("textbox", { name: "Timezone" }),
      );
      await user.keyboard("{Control>}a{/Control}America/New_York{Enter}");

      expect(await within(form).findByRole("status")).toHaveTextContent(
        "Timezone saved.",
      );
      expect(bodies).toEqual([{ timezone: "America/New_York" }]);
    });

    it("given the keyboard only, when the user opens the deletion dialog, closes it with Escape, then deletes the account, then each step works", async () => {
      const user = userEvent.setup();
      const bodies = acceptAccountDeletion();
      await openAccountPage();
      const open = screen.getByRole("button", { name: "Delete account" });

      await tabTo(user, open);
      await user.keyboard("{Enter}");
      await screen.findByRole("alertdialog", { name: "Delete your account?" });
      await user.keyboard("{Escape}");
      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      expect(open).toHaveFocus();
      expect(bodies).toEqual([]);

      await user.keyboard("{Enter}");
      const dialog = await screen.findByRole("alertdialog", {
        name: "Delete your account?",
      });
      await tabTo(user, within(dialog).getByLabelText("Password"));
      await user.keyboard("correct horse battery staple{Enter}");

      expect(
        await screen.findByRole("heading", { level: 1, name: "Log in" }),
      ).toBeInTheDocument();
      expect(bodies).toEqual([{ password: "correct horse battery staple" }]);
    });
  });

  describe("translation", () => {
    it("given the app in French, then the account page and its deletion dialog are translated", async () => {
      const user = userEvent.setup();
      const i18n = await initI18n();
      await i18n.changeLanguage("fr");
      server.use(...fakeAuth({ user: member, signedIn: true }));
      renderRoute("/settings/account");

      await screen.findByRole("heading", { level: 1, name: "Compte" });
      expect(accountDetails()).toEqual([
        ["Nom d'utilisateur", "alice"],
        ["E-mail", "alice@example.com"],
        ["Rôle", "Membre"],
      ]);
      const passwordForm = screen.getByRole("form", { name: "Mot de passe" });
      expect(
        within(passwordForm).getByLabelText("Mot de passe actuel"),
      ).toBeInTheDocument();
      expect(
        within(passwordForm).getByLabelText("Nouveau mot de passe"),
      ).toBeInTheDocument();
      expect(
        within(passwordForm).getByLabelText(
          "Confirmez le nouveau mot de passe",
        ),
      ).toBeInTheDocument();
      expect(
        within(passwordForm).getByRole("button", {
          name: "Changer le mot de passe",
        }),
      ).toBeInTheDocument();
      const timezoneForm = screen.getByRole("form", { name: "Fuseau horaire" });
      expect(timezoneForm).toHaveAccessibleDescription(
        "Vos journées commencent à minuit dans ce fuseau horaire. Le changer recalcule vos valeurs horaires et quotidiennes en arrière-plan.",
      );
      expect(
        within(timezoneForm).getByRole("textbox", { name: "Fuseau horaire" }),
      ).toBeInTheDocument();
      expect(
        within(timezoneForm).getByRole("button", { name: "Enregistrer" }),
      ).toBeInTheDocument();

      await user.click(
        screen.getByRole("button", { name: "Supprimer le compte" }),
      );
      const dialog = await screen.findByRole("alertdialog", {
        name: "Supprimer votre compte ?",
      });
      expect(dialog).toHaveAccessibleDescription(
        "Tous les échantillons, entraînements, parcours, imports, sources, jetons et sessions de votre compte seront supprimés. Cette action est irréversible.",
      );
      expect(within(dialog).getByLabelText("Mot de passe")).toBeInTheDocument();
      expect(
        within(dialog).getByRole("button", { name: "Annuler" }),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByRole("button", { name: "Supprimer le compte" }),
      ).toBeInTheDocument();
    });

    it.each([
      {
        name: "the password changed",
        act: async (user: UserEvent) => {
          acceptPasswordChange();
          const form = screen.getByRole("form", { name: "Mot de passe" });
          await user.type(
            within(form).getByLabelText("Mot de passe actuel"),
            validChange.current,
          );
          await user.type(
            within(form).getByLabelText("Nouveau mot de passe"),
            validChange.password,
          );
          await user.type(
            within(form).getByLabelText("Confirmez le nouveau mot de passe"),
            validChange.confirmation,
          );
          await user.click(
            within(form).getByRole("button", {
              name: "Changer le mot de passe",
            }),
          );
          return form;
        },
        message:
          "Votre mot de passe a été changé. Vos autres sessions ont été déconnectées.",
      },
      {
        name: "the timezone is saved",
        act: async (user: UserEvent) => {
          acceptPreferences();
          const form = screen.getByRole("form", { name: "Fuseau horaire" });
          await user.click(
            within(form).getByRole("button", { name: "Enregistrer" }),
          );
          return form;
        },
        message: "Fuseau horaire enregistré.",
      },
    ])(
      "given the app in French, when $name, then the page says so in French",
      async ({ act, message }) => {
        const user = userEvent.setup();
        const i18n = await initI18n();
        await i18n.changeLanguage("fr");
        server.use(...fakeAuth({ user: member, signedIn: true }));
        renderRoute("/settings/account");
        await screen.findByRole("heading", { level: 1, name: "Compte" });

        const form = await act(user);

        expect(await within(form).findByRole("status")).toHaveTextContent(
          message,
        );
      },
    );

    it("given the app in French, when the API answers last_admin to a deletion, then the dialog says so in French", async () => {
      const user = userEvent.setup();
      const i18n = await initI18n();
      await i18n.changeLanguage("fr");
      server.use(
        http.delete(accountPath, () =>
          rejection({ status: 409, code: "last_admin" }),
        ),
        ...fakeAuth({ user: admin, signedIn: true }),
      );
      renderRoute("/settings/account");
      await screen.findByRole("heading", { level: 1, name: "Compte" });

      await user.click(
        screen.getByRole("button", { name: "Supprimer le compte" }),
      );
      const dialog = await screen.findByRole("alertdialog");
      await user.type(within(dialog).getByLabelText("Mot de passe"), "x");
      await user.click(
        within(dialog).getByRole("button", { name: "Supprimer le compte" }),
      );

      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        "C'est le dernier administrateur actif de Verve. Nommez d'abord un autre compte administrateur.",
      );
    });
  });
});
