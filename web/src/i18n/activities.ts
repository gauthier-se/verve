import type { i18n } from "i18next";

import type Resources from "@/i18n/resources";

type ActivityKey = keyof Resources["activities"];

/**
 * The translated name of the workout activity type of `key`, or the key
 * itself for one that the translations do not hold, such as that of a newer
 * server.
 */
export function activityName(key: string, i18n: i18n): string {
  return isTranslatedActivity(key, i18n)
    ? i18n.t(key, { ns: "activities" })
    : key;
}

function isTranslatedActivity(key: string, i18n: i18n): key is ActivityKey {
  return i18n.exists(key, { ns: "activities" });
}
