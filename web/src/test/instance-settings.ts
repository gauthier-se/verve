import { http, HttpResponse } from "msw";

import type {
  InstanceSetting,
  InstanceSettings,
  UpdateAdminSettingsData,
} from "@/api/generated";
import { server } from "@/test/server";

/** The path of the instance settings, for admins. */
export const adminSettingsPath = "/api/v1/admin/settings";

/** The body of PATCH /api/v1/admin/settings. */
export type SettingsPatch = UpdateAdminSettingsData["body"];

/** The default value of each setting, null for none. */
const defaults: Record<string, string | null> = {
  public_url: null,
  default_language: "en",
};

/** The public URL of an instance whose configuration sets VERVE_PUBLIC_URL. */
export const publicURLOfEnvironment: InstanceSetting = {
  key: "public_url",
  value: "https://verve.example.com",
  origin: "environment",
  variable: "VERVE_PUBLIC_URL",
};

/** The public URL of an instance whose configuration does not set it. */
export const publicURLMissing: InstanceSetting = {
  key: "public_url",
  value: null,
  origin: "default",
};

/** The default language of an instance whose admin chose none, English. */
export const defaultLanguageNotChosen: InstanceSetting = {
  key: "default_language",
  value: "en",
  origin: "default",
};

/** The default language that an admin stored. */
export function defaultLanguageOfAdmin(value: string): InstanceSetting {
  return { key: "default_language", value, origin: "admin" };
}

/** The settings of the general group, by default as a fresh instance has them. */
export function generalSettings(
  publicURL: InstanceSetting = publicURLOfEnvironment,
  defaultLanguage: InstanceSetting = defaultLanguageNotChosen,
): InstanceSettings {
  return {
    groups: [{ key: "general", settings: [publicURL, defaultLanguage] }],
  };
}

/**
 * `stored` once `body` changed it, as the server stores it: a value becomes
 * the admin value of its setting, and null gives the setting its default
 * back. A setting left out keeps its value.
 */
function patched(stored: InstanceSettings, body: SettingsPatch) {
  const changes = body as Record<string, string | null | undefined>;
  return {
    groups: stored.groups.map((group) => ({
      ...group,
      settings: group.settings.map((setting): InstanceSetting => {
        const value = changes[setting.key];
        if (value === undefined) {
          return setting;
        }
        return value === null
          ? {
              key: setting.key,
              value: defaults[setting.key] ?? null,
              origin: "default",
            }
          : { key: setting.key, value, origin: "admin" };
      }),
    })),
  };
}

/**
 * Fakes the instance settings, starting from `initial`: GET answers them, and
 * PATCH changes them as the server does and answers them. Returns the bodies
 * of the PATCH requests, in order.
 */
export function fakeInstanceSettings(initial = generalSettings()) {
  let stored = initial;
  const bodies: SettingsPatch[] = [];
  server.use(
    http.get(adminSettingsPath, () => HttpResponse.json(stored)),
    http.patch<never, SettingsPatch>(adminSettingsPath, async ({ request }) => {
      const body = await request.json();
      bodies.push(body);
      stored = patched(stored, body);
      return HttpResponse.json(stored);
    }),
  );
  return bodies;
}
