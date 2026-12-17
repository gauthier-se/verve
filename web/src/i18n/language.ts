/** The languages that Verve has texts for, English first. */
export const supportedLanguages = ["en", "fr"] as const;

/** A language that Verve has texts for. */
export type Language = (typeof supportedLanguages)[number];

interface LanguageSources {
  /** The language preference of the user, which a page without a session has not. */
  preference?: Language | null | undefined;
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
 * The language of the app: the preference of the user, else the first
 * browser language that Verve supports, a regional code giving its language
 * (`fr-FR` gives French), else the default language of the instance when
 * Verve supports it, else English (FR-5 of platform-i18n.md).
 */
export function resolveLanguage({
  preference,
  browserLanguages,
  defaultLanguage,
}: LanguageSources): Language {
  if (preference) {
    return preference;
  }
  const candidates = [
    ...browserLanguages.map((code) => code.split("-")[0] ?? code),
    defaultLanguage,
  ];
  return candidates.find(isSupported) ?? "en";
}

function isSupported(code: string | undefined): code is Language {
  return supportedLanguages.some((language) => language === code);
}
