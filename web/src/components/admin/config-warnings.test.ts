import { describe, expect, it } from "vitest";

import {
  describeConfigWarning,
  warningCodes,
} from "@/components/admin/config-warnings";
import { initI18n } from "@/i18n";

/** The codes of the configuration warnings that internal/config gives. */
const serverCodes = ["public_url_missing"];

/** The translation function of `lng`. */
async function fixedT(lng: "en" | "fr") {
  const i18n = await initI18n();
  return i18n.getFixedT(lng);
}

describe("configuration warnings", () => {
  it("given the codes that internal/config gives, then the web app knows each of them, and no other", () => {
    expect([...warningCodes].sort()).toEqual(serverCodes);
  });

  it.each(["en", "fr"] as const)(
    "given every code that internal/config gives, then $0 translates it with its own texts",
    async (lng) => {
      const t = await fixedT(lng);
      const generic = describeConfigWarning(t, "newer_code");

      for (const code of serverCodes) {
        const { title, action } = describeConfigWarning(t, code);

        expect(title, code).toMatch(/\S/);
        expect(action, code).toMatch(/\S/);
        expect(title, code).not.toContain("configWarnings.");
        expect(action, code).not.toContain("configWarnings.");
        expect(action, code).not.toBe(generic.action);
      }
    },
  );

  it.each([
    {
      lng: "en",
      title: "VERVE_PUBLIC_URL is not set",
      action:
        "Secure cookies, OIDC and absolute links depend on it. Set VERVE_PUBLIC_URL to the address users reach Verve at, such as https://verve.example.com, then restart Verve.",
    },
    {
      lng: "fr",
      title: "VERVE_PUBLIC_URL n'est pas défini",
      action:
        "Les cookies sécurisés, OIDC et les liens absolus en dépendent. Définissez VERVE_PUBLIC_URL sur l'adresse à laquelle les utilisateurs accèdent à Verve, par exemple https://verve.example.com, puis redémarrez Verve.",
    },
  ] as const)(
    "given public_url_missing in $lng, then it says to set VERVE_PUBLIC_URL and restart",
    async ({ lng, title, action }) => {
      const t = await fixedT(lng);

      expect(describeConfigWarning(t, "public_url_missing")).toEqual({
        title,
        action,
      });
    },
  );

  it.each([
    {
      lng: "en",
      title: "Configuration warning: smtp_unreachable",
      action:
        "This version of the app does not know this warning. The server logs describe it.",
    },
    {
      lng: "fr",
      title: "Avertissement de configuration : smtp_unreachable",
      action:
        "Cette version de l'application ne connaît pas cet avertissement. Les journaux du serveur le décrivent.",
    },
  ] as const)(
    "given a code that a newer server gives, then $lng shows a generic warning that names it",
    async ({ lng, title, action }) => {
      const t = await fixedT(lng);

      expect(describeConfigWarning(t, "smtp_unreachable")).toEqual({
        title,
        action,
      });
    },
  );

  it.each([
    { lng: "en", count: 1, expected: "1 configuration warning" },
    { lng: "en", count: 2, expected: "2 configuration warnings" },
    { lng: "fr", count: 1, expected: "1 avertissement de configuration" },
    { lng: "fr", count: 2, expected: "2 avertissements de configuration" },
  ] as const)(
    "given $count warnings in $lng, then the mark of the Admin link reads $expected",
    async ({ lng, count, expected }) => {
      const t = await fixedT(lng);

      expect(t("nav.adminWarnings", { count })).toBe(expected);
    },
  );
});
