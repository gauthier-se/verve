import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";

import type { AuditEvent, CurrentUser } from "@/api/generated";
import {
  accountAuditPath,
  adminInEvents,
  aliceEvents,
  aliceLogin,
  aliceLoginWith,
  deletedInEvents,
  disabledByRoot,
  enabledByTheSystem,
  failedLogins,
  fakeAccountAudit,
  roleChangedByDeletedUser,
  unknownTypeEvent,
} from "@/test/audit";
import { initI18n } from "@/i18n";
import { rejection } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { admin, fakeAuth, member, server } from "@/test/server";

/** The title of the page in English. */
const title = "Security activity";

/** The title of the page in French. */
const frenchTitle = "Activité de sécurité";

/**
 * Opens the security activity page for `account`, once it shows its heading,
 * `heading`.
 */
async function openSecurityPage(
  account: CurrentUser = member,
  heading = title,
) {
  server.use(...fakeAuth({ user: account, signedIn: true }));
  const rendered = renderRoute("/settings/security");
  await screen.findByRole("heading", { level: 1, name: heading });
  return rendered;
}

/** Opens the security activity page for `account` in French. */
async function openFrenchSecurityPage(account: CurrentUser = member) {
  const i18n = await initI18n();
  await i18n.changeLanguage("fr");
  return openSecurityPage(account, frenchTitle);
}

/** The rows of the list of events named `name`, once it shows. */
async function eventRows(name = title) {
  const list = await screen.findByRole("list", { name });
  return within(list).getAllByRole("listitem");
}

/** The texts that `row` shows, in their order, without the icon. */
function rowTexts(row: HTMLElement) {
  return within(row)
    .getAllByText(/\S/)
    .map((element) => element.textContent);
}

/** The name of the icon of the category of the event of `row`. */
function categoryOf(row: HTMLElement) {
  return within(row).getByRole("img").getAttribute("aria-label");
}

/** The row of the only event that the page lists. */
async function onlyRow() {
  const rows = await eventRows();
  expect(rows).toHaveLength(1);
  const [row] = rows;
  if (row === undefined) {
    throw new Error("no row");
  }
  return row;
}

describe("security activity page", () => {
  describe("events", () => {
    it("given events, then the page lists them in the order of the API, newest first, each with the icon of its category, its translated type and its time in the timezone of the user", async () => {
      fakeAccountAudit(aliceEvents);
      await openSecurityPage();

      const rows = await eventRows();

      expect(rows.map(categoryOf)).toEqual([
        "Authentication",
        "Account",
        "Authentication",
        "Account",
        "Account",
        "Other",
      ]);
      expect(rows.map((row) => rowTexts(row).slice(0, 2))).toEqual([
        ["Login", "Nov 10, 2026, 9:30 AM"],
        ["Account disabled", "Nov 9, 2026, 6:00 PM"],
        ["Failed login", "Nov 8, 2026, 8:00 AM"],
        ["Account enabled", "Nov 7, 2026, 1:00 PM"],
        ["Role changed", "Nov 6, 2026, 1:00 PM"],
        ["auth.passkey_added", "Nov 5, 2026, 1:00 PM"],
      ]);
    });

    it("given a user in another timezone, then the time is in their timezone, not in the one of the browser", async () => {
      fakeAccountAudit([aliceLogin]);
      await openSecurityPage({ ...member, timezone: "Asia/Tokyo" });

      expect(rowTexts(await onlyRow()).slice(0, 2)).toEqual([
        "Login",
        "Nov 10, 2026, 5:30 PM",
      ]);
    });

    it("given events of the user alone, then their rows name no other user", async () => {
      fakeAccountAudit([aliceLogin, unknownTypeEvent]);
      await openSecurityPage();

      expect((await eventRows()).map(rowTexts)).toEqual([
        ["Login", "Nov 10, 2026, 9:30 AM", "198.51.100.7", "Safari on iPhone"],
        ["auth.passkey_added", "Nov 5, 2026, 1:00 PM"],
      ]);
    });
  });

  describe("other users", () => {
    it.each([
      {
        name: "an admin who disabled the account",
        event: disabledByRoot,
        text: "By root",
      },
      {
        name: "a user deleted since then",
        event: roleChangedByDeletedUser,
        text: "By a deleted user",
      },
      {
        name: "no actor, recorded by the system",
        event: enabledByTheSystem,
        text: "By the system",
      },
    ])(
      "given an event with $name, then the row names who acted",
      async ({ event, text }) => {
        fakeAccountAudit([event]);
        await openSecurityPage();

        expect(rowTexts(await onlyRow())).toContain(text);
      },
    );

    it.each([
      {
        name: "a failed login",
        event: failedLogins,
      },
      {
        name: "a rejected API token",
        event: {
          ...failedLogins,
          type: "token.rejected",
          count: 1,
          lastAt: failedLogins.occurredAt,
          payload: { id: 3, reason: "revoked" },
        },
      },
    ])(
      "given $name, whose sender is unknown, then the row does not name the system",
      async ({ event }) => {
        fakeAccountAudit([event]);
        await openSecurityPage();

        const texts = rowTexts(await onlyRow());
        expect(texts).not.toContain("By the system");
        expect(texts.filter((text) => text.startsWith("By "))).toEqual([]);
      },
    );

    it.each([
      {
        name: "another user",
        subject: { id: 5, username: "bob", deleted: false },
        text: "About bob",
      },
      {
        name: "a user deleted since then",
        subject: deletedInEvents,
        text: "About a deleted user",
      },
    ])(
      "given an admin who acted on $name, then the row names that user",
      async ({ subject, text }) => {
        const event: AuditEvent = {
          ...disabledByRoot,
          actor: adminInEvents,
          subject,
        };
        fakeAccountAudit([event]);
        await openSecurityPage(admin);

        const texts = rowTexts(await onlyRow());
        expect(texts).toContain(text);
        expect(texts.filter((part) => part.startsWith("By "))).toEqual([]);
      },
    );
  });

  describe("client", () => {
    it.each([
      {
        name: "a known browser and device",
        client: { browser: "Safari", device: "iPhone" },
        texts: ["198.51.100.7", "Safari on iPhone"],
      },
      {
        name: "a known browser only",
        client: { browser: "Chrome" },
        texts: ["198.51.100.7", "Chrome"],
      },
      {
        name: "a known device only",
        client: { device: "Android" },
        texts: ["198.51.100.7", "Android"],
      },
      {
        name: "neither a known browser nor a known device",
        client: {},
        texts: ["198.51.100.7"],
      },
    ])(
      "given an event whose client has $name, then the row shows its client IP and what is known of its browser and device",
      async ({ client, texts }) => {
        fakeAccountAudit([aliceLoginWith(client)]);
        await openSecurityPage();

        expect(rowTexts(await onlyRow())).toEqual([
          "Login",
          "Nov 10, 2026, 9:30 AM",
          ...texts,
        ]);
      },
    );

    it("given an event without a client, then the row shows none", async () => {
      fakeAccountAudit([enabledByTheSystem]);
      await openSecurityPage();

      expect(rowTexts(await onlyRow())).toEqual([
        "Account enabled",
        "Nov 7, 2026, 1:00 PM",
        "By the system",
      ]);
    });
  });

  describe("aggregation", () => {
    it("given an aggregated event, then the row shows its count and its last occurrence in the timezone of the user", async () => {
      fakeAccountAudit([failedLogins]);
      await openSecurityPage();

      expect(rowTexts(await onlyRow())).toEqual([
        "Failed login",
        "Nov 8, 2026, 8:00 AM",
        "22 times, last on Nov 8, 2026, 8:09 AM",
        "203.0.113.7",
      ]);
    });
  });

  describe("pages", () => {
    it("given more events than a page, when the user asks for more, then the next page loads from nextCursor below the first", async () => {
      const user = userEvent.setup();
      const { cursors } = fakeAccountAudit(aliceEvents, { pageSize: 4 });
      await openSecurityPage();

      expect(await eventRows()).toHaveLength(4);
      await user.click(screen.getByRole("button", { name: "Show more" }));

      await waitFor(async () => {
        expect(await eventRows()).toHaveLength(6);
      });
      expect((await eventRows()).map((row) => rowTexts(row)[0])).toEqual([
        "Login",
        "Account disabled",
        "Failed login",
        "Account enabled",
        "Role changed",
        "auth.passkey_added",
      ]);
      expect(cursors).toEqual([undefined, "4"]);
      expect(
        screen.queryByRole("button", { name: "Show more" }),
      ).not.toBeInTheDocument();
    });

    it("given a single page of events, then the page does not offer more", async () => {
      fakeAccountAudit(aliceEvents);
      await openSecurityPage();

      expect(await eventRows()).toHaveLength(6);
      expect(
        screen.queryByRole("button", { name: "Show more" }),
      ).not.toBeInTheDocument();
    });
  });

  describe("empty", () => {
    it("given a user without events, then the page says so", async () => {
      fakeAccountAudit([]);
      await openSecurityPage();

      expect(
        await screen.findByText("No security activity yet."),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("list", { name: "Security activity" }),
      ).not.toBeInTheDocument();
    });
  });

  describe("failures", () => {
    it("given the events cannot be loaded, then the page says so", async () => {
      server.use(
        http.get(accountAuditPath, () =>
          rejection({ status: 500, code: "internal" }),
        ),
      );
      await openSecurityPage();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Something went wrong. Try again.",
      );
    });
  });

  describe("keyboard", () => {
    it("given the keyboard only, when the user asks for more, then the next page loads below the first", async () => {
      const user = userEvent.setup();
      fakeAccountAudit(aliceEvents, { pageSize: 4 });
      await openSecurityPage();
      expect(await eventRows()).toHaveLength(4);

      const more = screen.getByRole("button", { name: "Show more" });
      for (let i = 0; i < 30 && document.activeElement !== more; i++) {
        await user.tab();
      }
      expect(more).toHaveFocus();
      await user.keyboard("{Enter}");

      await waitFor(async () => {
        expect(await eventRows()).toHaveLength(6);
      });
    });
  });

  describe("translation", () => {
    it("given the app in French, then the page, the categories, the types, the times, the other users, the clients, the aggregation and the action are translated", async () => {
      const user = userEvent.setup();
      fakeAccountAudit(aliceEvents, { pageSize: 4 });
      await openFrenchSecurityPage();

      expect(
        screen.getByText(
          "Les connexions, changements de mot de passe, jetons d'API et opérations sur les données de votre compte, des plus récents aux plus anciens. Repérez ce que vous n'avez pas fait.",
        ),
      ).toBeInTheDocument();
      await user.click(
        await screen.findByRole("button", { name: "Afficher plus" }),
      );
      await waitFor(async () => {
        expect(await eventRows(frenchTitle)).toHaveLength(6);
      });

      const rows = await eventRows(frenchTitle);
      expect(rows.map(categoryOf)).toEqual([
        "Authentification",
        "Compte",
        "Authentification",
        "Compte",
        "Compte",
        "Autre",
      ]);
      expect(rows.map(rowTexts)).toEqual([
        [
          "Connexion",
          "10 nov. 2026, 09:30",
          "198.51.100.7",
          "Safari sur iPhone",
        ],
        [
          "Compte désactivé",
          "9 nov. 2026, 18:00",
          "Par root",
          "192.0.2.20",
          "Firefox sur Mac",
        ],
        [
          "Échec de connexion",
          "8 nov. 2026, 08:00",
          "22 fois, la dernière le 8 nov. 2026, 08:09",
          "203.0.113.7",
        ],
        ["Compte activé", "7 nov. 2026, 13:00", "Par le système"],
        ["Rôle modifié", "6 nov. 2026, 13:00", "Par un utilisateur supprimé"],
        ["auth.passkey_added", "5 nov. 2026, 13:00"],
      ]);
    });

    it.each([
      {
        name: "another user",
        subject: { id: 5, username: "bob", deleted: false },
        text: "Concernant bob",
      },
      {
        name: "a user deleted since then",
        subject: deletedInEvents,
        text: "Concernant un utilisateur supprimé",
      },
    ])(
      "given the app in French and an admin who acted on $name, then the row names that user in French",
      async ({ subject, text }) => {
        fakeAccountAudit([
          { ...disabledByRoot, actor: adminInEvents, subject },
        ]);
        await openFrenchSecurityPage(admin);

        const [row] = await eventRows(frenchTitle);
        expect(row && rowTexts(row)).toContain(text);
      },
    );

    it("given the app in French and a user without events, then the page says so in French", async () => {
      fakeAccountAudit([]);
      await openFrenchSecurityPage();

      expect(
        await screen.findByText("Aucune activité de sécurité pour l'instant."),
      ).toBeInTheDocument();
    });

    it("given the app in French, when the events cannot be loaded, then the page says so in French", async () => {
      server.use(
        http.get(accountAuditPath, () =>
          rejection({ status: 500, code: "internal" }),
        ),
      );
      await openFrenchSecurityPage();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Une erreur s'est produite. Réessayez.",
      );
    });
  });
});
