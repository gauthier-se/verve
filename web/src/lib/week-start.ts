import type { Preferences } from "@/api/generated";

/** A week start of the preferences: `monday` or `sunday`. */
export type WeekStart = NonNullable<Preferences["weekStart"]>;

/** The week info of a locale, whose first day runs from 1, Monday, to 7, Sunday. */
interface WeekInfo {
  firstDay: number;
}

/**
 * A locale as engines give its week info: `getWeekInfo()` in recent ones and
 * the `weekInfo` getter in older ones, while the ES2023 types know neither.
 */
interface LocaleWeekInfo {
  getWeekInfo?: () => WeekInfo;
  weekInfo?: WeekInfo;
}

/** The first day of the week info of `Intl.Locale`, Sunday. */
const sunday = 7;

/** The week info of `locale`, or undefined when the engine gives none. */
function weekInfo(locale: string): WeekInfo | undefined {
  let intlLocale: LocaleWeekInfo;
  try {
    intlLocale = new Intl.Locale(locale) as LocaleWeekInfo;
  } catch {
    return undefined;
  }
  return intlLocale.getWeekInfo?.() ?? intlLocale.weekInfo;
}

/**
 * The week start of `locale`: `sunday` when its week info gives Sunday as the
 * first day, and `monday` when it gives another day, or when the engine
 * gives none, as the server does for a user without one (FR-4 of
 * user-preferences-and-profile.md).
 */
export function localeWeekStart(locale: string): WeekStart {
  return weekInfo(locale)?.firstDay === sunday ? "sunday" : "monday";
}

/**
 * The week start of the locale of the browser, which the server never sees,
 * so that the setup wizard and the first-login timezone dialog store it.
 */
export function browserWeekStart(): WeekStart {
  return localeWeekStart(navigator.language);
}
