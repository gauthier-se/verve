import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";

import type { CurrentUser } from "@/api/generated";
import { getCurrentUserQueryKey } from "@/api/generated/@tanstack/react-query.gen";
import { initI18n } from "@/i18n";
import { rejection } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { fakeAuth, member, server } from "@/test/server";
import {
  currentSession,
  fakeSessions,
  iPhoneSession,
  sessionsPath,
  unknownSession,
} from "@/test/sessions";

/**
 * Opens the sessions page for `account`, once it shows its heading, which
 * reads the same in English and in French.
 */
async function openSessionsPage(account: CurrentUser = member) {
  server.use(...fakeAuth({ user: account, signedIn: true }));
  const rendered = renderRoute("/settings/sessions");
  await screen.findByRole("heading", { level: 1, name: "Sessions" });
  return rendered;
}

/** The rows of the table of sessions, without its header row. */
async function sessionRows() {
  const table = await screen.findByRole("table", { name: "Sessions" });
  return within(table).getAllByRole("row").slice(1);
}

/** The row of the session whose browser is `browser`. */
async function findSessionRow(browser: string) {
  const row = (await sessionRows()).find(
    (candidate) => within(candidate).queryByText(browser) !== null,
  );
  if (row === undefined) {
    throw new Error(`no row for the session of ${browser}`);
  }
  return row;
}

/** The texts of the cells of `row`, in the order of the columns. */
function cellTexts(row: HTMLElement) {
  return within(row)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);
}

/** The browsers of the sessions that the table lists, in its order. */
async function listedBrowsers() {
  return (await sessionRows()).map((row) => cellTexts(row)[0]);
}

/** Opens the confirmation of the button named `button` with a click. */
async function openConfirmation(user: UserEvent, button: string) {
  await user.click(await screen.findByRole("button", { name: button }));
  return screen.findByRole("alertdialog");
}

/** Moves the focus with Tab until it reaches `target`. */
async function tabTo(user: UserEvent, target: HTMLElement) {
  for (let i = 0; i < 30 && document.activeElement !== target; i++) {
    await user.tab();
  }
  expect(target).toHaveFocus();
}

/** Opens the sessions page for `member` in French. */
async function openFrenchSessionsPage() {
  const i18n = await initI18n();
  await i18n.changeLanguage("fr");
  return openSessionsPage();
}

/** The server answers the requests of `method` to `path` with 500. */
function failing(method: "get" | "delete", path: string) {
  server.use(
    http[method](path, () => rejection({ status: 500, code: "internal" })),
  );
}

describe("sessions page", () => {
  describe("table", () => {
    it("given sessions, then a table shows the browser, device, method, client IP and last activity of each in the timezone of the user, in the order of the API", async () => {
      fakeSessions([currentSession, iPhoneSession, unknownSession]);
      await openSessionsPage();

      const table = await screen.findByRole("table", { name: "Sessions" });
      expect(
        within(table)
          .getAllByRole("columnheader")
          .map((header) => header.textContent),
      ).toEqual([
        "Browser",
        "Device",
        "Method",
        "Client IP",
        "Last activity",
        "Actions",
      ]);
      expect((await sessionRows()).map(cellTexts)).toEqual([
        [
          "FirefoxCurrent session",
          "Mac",
          "Password",
          "192.0.2.20",
          "Nov 11, 2026, 12:58 PM",
          "Revoke",
        ],
        [
          "Safari",
          "iPhone",
          "Password",
          "198.51.100.7",
          "Nov 10, 2026, 9:30 AM",
          "Revoke",
        ],
        [
          "Unknown",
          "Unknown",
          "Password",
          "Unknown",
          "Oct 2, 2026, 6:05 PM",
          "Revoke",
        ],
      ]);
    });

    it("given sessions that the API sends in another order, then the table keeps the order of the API", async () => {
      fakeSessions([unknownSession, currentSession, iPhoneSession]);
      await openSessionsPage();

      expect(await listedBrowsers()).toEqual([
        "Unknown",
        "FirefoxCurrent session",
        "Safari",
      ]);
    });

    it("given a user in another timezone, then the last activity is in their timezone, not in the one of the browser", async () => {
      fakeSessions([currentSession, iPhoneSession]);
      await openSessionsPage({ ...member, timezone: "Asia/Tokyo" });

      expect(cellTexts(await findSessionRow("Safari"))[4]).toBe(
        "Nov 10, 2026, 5:30 PM",
      );
    });
  });

  describe("current session", () => {
    it("given the current session, then its row is labeled as the current session in text, and no other row is", async () => {
      fakeSessions([iPhoneSession, currentSession]);
      await openSessionsPage();

      expect(
        within(await findSessionRow("Firefox")).getByText("Current session"),
      ).toBeInTheDocument();
      expect(
        within(await findSessionRow("Safari")).queryByText("Current session"),
      ).not.toBeInTheDocument();
    });
  });

  describe("revocation", () => {
    it("given another session, when the user revokes it and confirms, then the app sends its revocation and the list no longer shows it", async () => {
      const user = userEvent.setup();
      const { revoked } = fakeSessions([currentSession, iPhoneSession]);
      await openSessionsPage();

      const dialog = await openConfirmation(
        user,
        "Revoke the session of Safari on iPhone",
      );
      expect(dialog).toHaveAccessibleName(
        "Revoke the session of Safari on iPhone?",
      );
      expect(dialog).toHaveAccessibleDescription(
        "That browser is signed out at its next request.",
      );
      await user.click(
        within(dialog).getByRole("button", { name: "Revoke session" }),
      );

      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      expect(revoked).toEqual([iPhoneSession.id]);
      expect(await listedBrowsers()).toEqual(["FirefoxCurrent session"]);
    });

    it("given a session whose browser and device are unknown, then its revoke action says so", async () => {
      fakeSessions([currentSession, unknownSession]);
      await openSessionsPage();

      expect(
        await screen.findByRole("button", {
          name: "Revoke the session of an unknown browser on an unknown device",
        }),
      ).toBeInTheDocument();
    });

    it("given the confirmation, when the user cancels, then nothing is revoked", async () => {
      const user = userEvent.setup();
      const { revoked } = fakeSessions([currentSession, iPhoneSession]);
      await openSessionsPage();

      const dialog = await openConfirmation(
        user,
        "Revoke the session of Safari on iPhone",
      );
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      expect(revoked).toEqual([]);
      expect(await listedBrowsers()).toEqual([
        "FirefoxCurrent session",
        "Safari",
      ]);
    });

    it("given the current session, when the user revokes it and confirms, then the app clears the data it cached for the account and goes to the login page, as the logout does", async () => {
      const user = userEvent.setup();
      const { revoked } = fakeSessions([currentSession, iPhoneSession]);
      const { queryClient, router } = await openSessionsPage();
      const cachedKey = ["data of the account"];
      queryClient.setQueryData(cachedKey, "health data");

      const dialog = await openConfirmation(user, "Revoke the current session");
      expect(dialog).toHaveAccessibleName("Revoke the current session?");
      expect(dialog).toHaveAccessibleDescription(
        "You are logged out in this browser.",
      );
      await user.click(
        within(dialog).getByRole("button", { name: "Revoke session" }),
      );

      expect(
        await screen.findByRole("heading", { level: 1, name: "Log in" }),
      ).toBeInTheDocument();
      expect(revoked).toEqual([currentSession.id]);
      expect(router.state.location.pathname).toBe("/login");
      expect(router.state.location.search).toEqual({});
      expect(queryClient.getQueryData(cachedKey)).toBeUndefined();
      expect(
        queryClient.getQueryData(getCurrentUserQueryKey()),
      ).toBeUndefined();
    });
  });

  describe("other sessions", () => {
    it("given other sessions, when the user signs them out and confirms, then the app sends their revocation and the list shows the current session only", async () => {
      const user = userEvent.setup();
      const { revoked, revokedOthers } = fakeSessions([
        iPhoneSession,
        currentSession,
        unknownSession,
      ]);
      await openSessionsPage();

      const dialog = await openConfirmation(user, "Sign out other sessions");
      expect(dialog).toHaveAccessibleName("Sign out the other sessions?");
      expect(dialog).toHaveAccessibleDescription(
        "Every session but this one is signed out at its next request.",
      );
      await user.click(
        within(dialog).getByRole("button", { name: "Sign out other sessions" }),
      );

      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      expect(revokedOthers.count).toBe(1);
      expect(revoked).toEqual([]);
      expect(await listedBrowsers()).toEqual(["FirefoxCurrent session"]);
    });

    it("given the current session only, then the page does not offer to sign out other sessions", async () => {
      fakeSessions([currentSession]);
      await openSessionsPage();

      await screen.findByRole("table", { name: "Sessions" });
      expect(
        screen.queryByRole("button", { name: "Sign out other sessions" }),
      ).not.toBeInTheDocument();
    });
  });

  describe("failures", () => {
    it("given the sessions cannot be loaded, then the page says so", async () => {
      failing("get", sessionsPath);
      await openSessionsPage();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Something went wrong. Try again.",
      );
    });

    it.each([
      {
        name: "the revocation of another session",
        path: `${sessionsPath}/${iPhoneSession.id}`,
        button: "Revoke the session of Safari on iPhone",
        confirm: "Revoke session",
      },
      {
        name: "the revocation of the current session",
        path: `${sessionsPath}/${currentSession.id}`,
        button: "Revoke the current session",
        confirm: "Revoke session",
      },
      {
        name: "the sign out of the other sessions",
        path: sessionsPath,
        button: "Sign out other sessions",
        confirm: "Sign out other sessions",
      },
    ])(
      "given $name fails, then the confirmation says so and stays open, and the list is unchanged",
      async ({ path, button, confirm }) => {
        const user = userEvent.setup();
        fakeSessions([currentSession, iPhoneSession]);
        failing("delete", path);
        const { router } = await openSessionsPage();

        const dialog = await openConfirmation(user, button);
        await user.click(within(dialog).getByRole("button", { name: confirm }));

        expect(await within(dialog).findByRole("alert")).toHaveTextContent(
          "Something went wrong. Try again.",
        );
        expect(screen.getByRole("alertdialog")).toBe(dialog);
        expect(router.state.location.pathname).toBe("/settings/sessions");
        // The open confirmation hides the page from the accessibility tree.
        await user.click(
          within(dialog).getByRole("button", { name: "Cancel" }),
        );
        expect(await listedBrowsers()).toEqual([
          "FirefoxCurrent session",
          "Safari",
        ]);
      },
    );
  });

  describe("keyboard", () => {
    it("given the keyboard only, when the user revokes another session, signs out the others and revokes the current one, then each step works and the focus stays on the page", async () => {
      const user = userEvent.setup();
      const { revoked, revokedOthers } = fakeSessions([
        currentSession,
        iPhoneSession,
        unknownSession,
      ]);
      const { router } = await openSessionsPage();
      const heading = screen.getByRole("heading", {
        level: 1,
        name: "Sessions",
      });

      const revoke = await screen.findByRole("button", {
        name: "Revoke the session of Safari on iPhone",
      });
      await tabTo(user, revoke);
      await user.keyboard("{Enter}");
      await screen.findByRole("alertdialog");
      await user.keyboard("{Escape}");
      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      expect(revoke).toHaveFocus();

      await user.keyboard("{Enter}");
      const dialog = await screen.findByRole("alertdialog");
      await tabTo(
        user,
        within(dialog).getByRole("button", { name: "Revoke session" }),
      );
      await user.keyboard("{Enter}");
      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      expect(revoked).toEqual([iPhoneSession.id]);
      await waitFor(() => {
        expect(heading).toHaveFocus();
      });

      await user.tab();
      expect(
        screen.getByRole("button", { name: "Sign out other sessions" }),
      ).toHaveFocus();
      await user.keyboard("{Enter}");
      const others = await screen.findByRole("alertdialog");
      await tabTo(
        user,
        within(others).getByRole("button", { name: "Sign out other sessions" }),
      );
      await user.keyboard("{Enter}");
      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      expect(revokedOthers.count).toBe(1);
      await waitFor(() => {
        expect(heading).toHaveFocus();
      });
      expect(await listedBrowsers()).toEqual(["FirefoxCurrent session"]);

      await tabTo(
        user,
        screen.getByRole("button", { name: "Revoke the current session" }),
      );
      await user.keyboard("{Enter}");
      const current = await screen.findByRole("alertdialog");
      await tabTo(
        user,
        within(current).getByRole("button", { name: "Revoke session" }),
      );
      await user.keyboard("{Enter}");

      expect(
        await screen.findByRole("heading", { level: 1, name: "Log in" }),
      ).toBeInTheDocument();
      expect(router.state.location.pathname).toBe("/login");
    });
  });

  describe("translation", () => {
    it("given the app in French, then the page, its table, the methods and the actions are translated", async () => {
      fakeSessions([currentSession, iPhoneSession, unknownSession]);
      await openFrenchSessionsPage();

      expect(
        screen.getByText(
          "Là où votre compte est connecté, de la plus récemment active à la plus ancienne. Révoquez une session que vous ne reconnaissez pas.",
        ),
      ).toBeInTheDocument();
      const table = await screen.findByRole("table", { name: "Sessions" });
      expect(
        within(table)
          .getAllByRole("columnheader")
          .map((header) => header.textContent),
      ).toEqual([
        "Navigateur",
        "Appareil",
        "Méthode",
        "Adresse IP",
        "Dernière activité",
        "Actions",
      ]);
      expect((await sessionRows()).map(cellTexts)).toEqual([
        [
          "FirefoxSession actuelle",
          "Mac",
          "Mot de passe",
          "192.0.2.20",
          "11 nov. 2026, 12:58",
          "Révoquer",
        ],
        [
          "Safari",
          "iPhone",
          "Mot de passe",
          "198.51.100.7",
          "10 nov. 2026, 09:30",
          "Révoquer",
        ],
        [
          "Inconnu",
          "Inconnu",
          "Mot de passe",
          "Inconnue",
          "2 oct. 2026, 18:05",
          "Révoquer",
        ],
      ]);
      for (const name of [
        "Déconnecter les autres sessions",
        "Révoquer la session actuelle",
        "Révoquer la session Safari sur iPhone",
        "Révoquer la session d'un navigateur inconnu sur un appareil inconnu",
      ]) {
        expect(screen.getByRole("button", { name })).toBeInTheDocument();
      }
    });

    it.each([
      {
        name: "the revocation of another session",
        button: "Révoquer la session Safari sur iPhone",
        title: "Révoquer la session Safari sur iPhone ?",
        description: "Ce navigateur sera déconnecté à sa prochaine requête.",
        confirm: "Révoquer la session",
      },
      {
        name: "the revocation of the current session",
        button: "Révoquer la session actuelle",
        title: "Révoquer la session actuelle ?",
        description: "Ce navigateur sera déconnecté de votre compte.",
        confirm: "Révoquer la session",
      },
      {
        name: "the sign out of the other sessions",
        button: "Déconnecter les autres sessions",
        title: "Déconnecter les autres sessions ?",
        description:
          "Toutes les sessions sauf celle-ci seront déconnectées à leur prochaine requête.",
        confirm: "Déconnecter les autres sessions",
      },
    ])(
      "given the app in French, then the confirmation of $name is translated",
      async ({ button, title, description, confirm }) => {
        const user = userEvent.setup();
        fakeSessions([currentSession, iPhoneSession]);
        await openFrenchSessionsPage();

        const dialog = await openConfirmation(user, button);

        expect(dialog).toHaveAccessibleName(title);
        expect(dialog).toHaveAccessibleDescription(description);
        expect(
          within(dialog).getByRole("button", { name: "Annuler" }),
        ).toBeInTheDocument();
        expect(
          within(dialog).getByRole("button", { name: confirm }),
        ).toBeInTheDocument();
      },
    );

    it("given the app in French, when a revocation fails, then the confirmation says so in French", async () => {
      const user = userEvent.setup();
      fakeSessions([currentSession, iPhoneSession]);
      failing("delete", `${sessionsPath}/${iPhoneSession.id}`);
      await openFrenchSessionsPage();

      const dialog = await openConfirmation(
        user,
        "Révoquer la session Safari sur iPhone",
      );
      await user.click(
        within(dialog).getByRole("button", { name: "Révoquer la session" }),
      );

      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        "Une erreur s'est produite. Réessayez.",
      );
    });
  });
});
