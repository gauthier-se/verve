import { useEffect } from "react";
import { getI18n } from "react-i18next";

import { showsPseudoLocale } from "@/i18n";
import { type LanguageSources, resolveLanguage } from "@/i18n/language";

/**
 * The sources of the language other than the browser: the preference is
 * undefined on a page without a session and until the preferences load, and
 * the default language of the instance until the metadata loads.
 */
type AppLanguageSources = Omit<LanguageSources, "browserLanguages">;

/**
 * Shows the app in the language of `resolveLanguage`, from the preference,
 * the browser languages and the default language of the instance, and
 * switches it without a reload when one of them changes. The pseudo-locale
 * of development keeps English.
 *
 * The language applies when the resolved one changes, so that a page can
 * show another one meanwhile: setup shows the language that the admin chose
 * at once, which the shell resolves from their preference once the pages of
 * the session open. The instance comes from `getI18n()`, since the `i18n` of
 * `useTranslation()` changes with each language, which would apply the
 * resolved one again.
 */
export function useAppLanguage({
  preference,
  defaultLanguage,
}: AppLanguageSources) {
  const language = resolveLanguage({
    preference,
    browserLanguages: navigator.languages,
    defaultLanguage,
  });

  useEffect(() => {
    const i18n = getI18n();
    if (i18n.language !== language && !showsPseudoLocale(i18n)) {
      void i18n.changeLanguage(language);
    }
  }, [language]);
}
