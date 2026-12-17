import { useEffect } from "react";
import { useTranslation } from "react-i18next";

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
 */
export function useAppLanguage({
  preference,
  defaultLanguage,
}: AppLanguageSources) {
  const { i18n } = useTranslation();
  const language = resolveLanguage({
    preference,
    browserLanguages: navigator.languages,
    defaultLanguage,
  });

  useEffect(() => {
    if (i18n.language !== language && !showsPseudoLocale(i18n)) {
      void i18n.changeLanguage(language);
    }
  }, [i18n, language]);
}
