import { describe, expect, it } from "vitest";

import { resolveLanguage } from "@/i18n/language";

describe("resolveLanguage", () => {
  it.each([
    {
      given: "a language preference",
      preference: "fr",
      browserLanguages: ["en-US", "en"],
      defaultLanguage: "en",
      expected: "fr",
    },
    {
      given: "no preference and a supported browser language",
      preference: null,
      browserLanguages: ["fr-FR", "en"],
      defaultLanguage: "en",
      expected: "fr",
    },
    {
      given:
        "no preference and a supported browser language after an unsupported one",
      preference: null,
      browserLanguages: ["de-DE", "fr"],
      defaultLanguage: "en",
      expected: "fr",
    },
    {
      given: "no preference and no supported browser language",
      preference: null,
      browserLanguages: ["de-DE", "de"],
      defaultLanguage: "fr",
      expected: "fr",
    },
    {
      given: "no preference, no browser language and a default language",
      preference: null,
      browserLanguages: [],
      defaultLanguage: "fr",
      expected: "fr",
    },
    {
      given:
        "no preference, no supported browser language and a default language that Verve does not know",
      preference: null,
      browserLanguages: ["de-DE"],
      defaultLanguage: "it",
      expected: "en",
    },
    {
      given:
        "no preference, no supported browser language and no default language yet",
      preference: undefined,
      browserLanguages: ["de-DE"],
      defaultLanguage: undefined,
      expected: "en",
    },
  ] as const)(
    "given $given, then the language is $expected",
    ({ preference, browserLanguages, defaultLanguage, expected }) => {
      expect(
        resolveLanguage({ preference, browserLanguages, defaultLanguage }),
      ).toBe(expected);
    },
  );

  it("given a language preference that Verve does not know, as a newer server can send, then the order without a preference applies", () => {
    expect(
      resolveLanguage({
        preference: "de",
        browserLanguages: ["fr-FR"],
        defaultLanguage: "en",
      }),
    ).toBe("fr");
  });

  it("given a page without a session, which has no preference, then a French browser gives French whatever the default language", () => {
    expect(
      resolveLanguage({
        browserLanguages: ["fr-CA"],
        defaultLanguage: "en",
      }),
    ).toBe("fr");
  });
});
