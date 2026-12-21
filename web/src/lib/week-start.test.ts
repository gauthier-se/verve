import { describe, expect, it, onTestFinished } from "vitest";

import { localeWeekStart } from "@/lib/week-start";

/**
 * Makes `Intl.Locale` give its week info as an older engine does, until the
 * end of the test: through the `weekInfo` getter, without `getWeekInfo`, or
 * not at all.
 */
function stubOlderEngine(weekInfo: "getter" | "none") {
  // The ES2023 types do not declare the prototype of Intl.Locale.
  const prototype = Intl.Locale.prototype as Intl.Locale;
  const method = Object.getOwnPropertyDescriptor(prototype, "getWeekInfo");
  if (method === undefined) {
    throw new Error("The engine of the tests has no Intl.Locale getWeekInfo");
  }
  const getWeekInfo = method.value as (this: Intl.Locale) => unknown;
  Reflect.deleteProperty(prototype, "getWeekInfo");
  if (weekInfo === "getter") {
    Object.defineProperty(prototype, "weekInfo", {
      configurable: true,
      get(this: Intl.Locale) {
        return getWeekInfo.call(this);
      },
    });
  }
  onTestFinished(() => {
    Reflect.deleteProperty(prototype, "weekInfo");
    Object.defineProperty(prototype, "getWeekInfo", method);
  });
}

describe("localeWeekStart", () => {
  it.each([
    // The week info of these locales gives Sunday as the first day.
    { locale: "en-US", expected: "sunday" },
    { locale: "pt-BR", expected: "sunday" },
    { locale: "he-IL", expected: "sunday" },
    // Without a region, the likely subtags give one: en-Latn-US.
    { locale: "en", expected: "sunday" },
    // Monday.
    { locale: "fr-FR", expected: "monday" },
    { locale: "en-GB", expected: "monday" },
    { locale: "fr", expected: "monday" },
    // Saturday, which Verve does not offer.
    { locale: "ar-EG", expected: "monday" },
    // A locale that Intl.Locale refuses has no week info.
    { locale: "", expected: "monday" },
    { locale: "not a locale", expected: "monday" },
  ] as const)(
    "given the browser locale $locale and an engine with getWeekInfo, then the week starts on $expected",
    ({ locale, expected }) => {
      expect(localeWeekStart(locale)).toBe(expected);
    },
  );

  it.each([
    { locale: "en-US", expected: "sunday" },
    { locale: "fr-FR", expected: "monday" },
  ] as const)(
    "given the browser locale $locale and an older engine with the weekInfo getter, then the week starts on $expected",
    ({ locale, expected }) => {
      stubOlderEngine("getter");

      expect(localeWeekStart(locale)).toBe(expected);
    },
  );

  it.each(["en-US", "fr-FR"])(
    "given the browser locale %s and an engine without week info, then the week starts on monday",
    (locale) => {
      stubOlderEngine("none");

      expect(localeWeekStart(locale)).toBe("monday");
    },
  );
});
