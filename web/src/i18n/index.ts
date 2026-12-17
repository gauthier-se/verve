import i18next, { type i18n } from "i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import { initReactI18next } from "react-i18next";

import { supportedLanguages } from "@/i18n/language";
import enActivities from "@/locales/en/activities.json";
import enCommon from "@/locales/en/common.json";
import enMetrics from "@/locales/en/metrics.json";
import frActivities from "@/locales/fr/activities.json";
import frCommon from "@/locales/fr/common.json";
import frMetrics from "@/locales/fr/metrics.json";

/**
 * Query parameter value enabling the pseudo-locale in development builds, and
 * the name of its post-processor.
 */
const pseudoLanguage = "pseudo";

/**
 * Whether `instance` shows the pseudo-locale of development, which keeps the
 * app in English: the language of the preference, the browser and the
 * instance does not apply then.
 */
export function showsPseudoLocale(instance: i18n): boolean {
  return [instance.options.postProcess].flat().includes(pseudoLanguage);
}

/**
 * Creates and initializes the i18next instance used by react-i18next, in the
 * first browser language that Verve supports, else English, until the app
 * shell applies the preference of the user or the default language of the
 * instance (`useAppLanguage`). Every call creates a new instance, which
 * becomes the one `useTranslation` and the formatters in `@/i18n/format` use.
 */
export async function initI18n(): Promise<i18n> {
  const instance = i18next.createInstance();
  instance.on("languageChanged", () => {
    // The detected language can be a regional variant such as "en-US": the
    // resolved one is the language whose texts are displayed.
    document.documentElement.lang = instance.resolvedLanguage ?? "en";
  });

  // Vite replaces import.meta.env.DEV with false in production builds, which
  // drops the pseudo-locale and its post-processor from the bundle.
  const pseudo =
    import.meta.env.DEV &&
    new URLSearchParams(window.location.search).get("lng") === pseudoLanguage;
  const pseudoPostProcessor = pseudo
    ? (await import("@/i18n/pseudo")).pseudoPostProcessor
    : undefined;
  if (pseudoPostProcessor) {
    instance.use(pseudoPostProcessor);
  }

  await instance
    .use(LanguageDetector)
    .use(initReactI18next)
    .init({
      resources: {
        en: { common: enCommon, metrics: enMetrics, activities: enActivities },
        fr: { common: frCommon, metrics: frMetrics, activities: frActivities },
      },
      supportedLngs: supportedLanguages,
      fallbackLng: "en",
      load: "languageOnly",
      defaultNS: "common",
      ns: ["common", "metrics", "activities"],
      interpolation: { escapeValue: false },
      detection: {
        order: ["navigator"],
        caches: [],
        // "fr-FR" becomes "fr", so i18n.language is always a supported code.
        convertDetectedLanguage: (lng) => lng.split("-")[0] ?? lng,
      },
      ...(pseudoPostProcessor && {
        lng: "en",
        postProcess: [pseudoPostProcessor.name],
      }),
    });

  return instance;
}
