import type { TFunction } from "i18next";

/** The languages that Verve has texts for, English first. */
export const supportedLanguages = ["en", "fr"] as const;

/** A language that Verve has texts for. */
export type Language = (typeof supportedLanguages)[number];

/** The names of the languages, each in its own language. */
export function languageNames(t: TFunction): Record<Language, string> {
  return {
    en: t("preferences.display.languages.en"),
    fr: t("preferences.display.languages.fr"),
  };
}

/** What the language of the app comes from. */
export interface LanguageSources {
  /**
   * The language preference of the user, which a page without a session has
   * not, and which a newer server can give in a language that Verve does not
   * know.
   */
  preference?: string | null | undefined;
  /** The languages of the browser, in its order, such as `navigator.languages`. */
  browserLanguages: readonly string[];
  /**
   * The default language of the instance, from `GET /api/v1/meta`, which a
   * newer server can give in a language that Verve does not know, and which
   * is unknown until the metadata loads.
   */
  defaultLanguage?: string | undefined;
}

/**
 * The language of the app, the first that Verve supports of: the preference
 * of the user, the browser languages, a regional code giving its language
 * (`fr-FR` gives French), and the default language of the instance, else
 * English (FR-5 of platform-i18n.md).
 */
export function resolveLanguage({
  preference,
  browserLanguages,
  defaultLanguage,
}: LanguageSources): Language {
  const candidates = [
    preference,
    ...browserLanguages.map((code) => code.split("-")[0] ?? code),
    defaultLanguage,
  ];
  return candidates.find(isSupportedLanguage) ?? "en";
}

/** Whether Verve has texts for the language of `code`. */
export function isSupportedLanguage(
  code: string | null | undefined,
): code is Language {
  return supportedLanguages.some((language) => language === code);
}
