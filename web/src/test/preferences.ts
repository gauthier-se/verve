import { http, HttpResponse } from "msw";

import type {
  HeartRate,
  Preferences,
  Units,
  UpdatePreferencesInputBody,
} from "@/api/generated";
import { server } from "@/test/server";
import { preferencesPath } from "@/test/timezone";

/** The preferences of a user who confirmed a timezone and chose nothing else. */
export const noPreferences: Preferences = {
  timezone: "Europe/Paris",
  language: null,
  unitSystem: null,
  units: {
    weight: null,
    distance: null,
    height: null,
    energy: null,
    temperature: null,
    elevation: null,
  },
  theme: null,
  weekStart: null,
  sleepWindowStart: null,
  staleThresholdHours: null,
  goals: { steps: null, sleepMinutes: null, exerciseMinutesPerWeek: null },
  heartRate: {
    maxHeartRate: null,
    restingHeartRate: null,
    zoneMethod: null,
    zoneBounds: null,
  },
  todayLayout: null,
};

/** Answers GET /api/v1/account/preferences with `preferences`. */
export function answerPreferences(preferences: Preferences = noPreferences) {
  server.use(http.get(preferencesPath, () => HttpResponse.json(preferences)));
}

/**
 * The preferences of `stored` once `body` changed them, as the server stores
 * them: a preference left out stays, `null` unsets one, and an object
 * replaces the stored one as a whole, its fields left out taking their
 * default.
 */
function patched(
  stored: Preferences,
  body: UpdatePreferencesInputBody,
): Preferences {
  const next = { ...stored, ...body } as Preferences;
  if ("units" in body) {
    next.units = { ...noPreferences.units, ...body.units } as Units;
  }
  if ("goals" in body) {
    next.goals = { ...noPreferences.goals, ...body.goals };
  }
  if ("heartRate" in body) {
    next.heartRate = {
      ...noPreferences.heartRate,
      ...body.heartRate,
    } as HeartRate;
  }
  return next;
}

/**
 * Fakes the preferences of the user of the session, starting from `initial`:
 * GET answers them, and PATCH changes them as the server does and answers
 * them. Returns the bodies of the PATCH requests, in order.
 */
export function fakePreferences(initial: Preferences = noPreferences) {
  let stored = initial;
  const bodies: UpdatePreferencesInputBody[] = [];
  server.use(
    http.get(preferencesPath, () => HttpResponse.json(stored)),
    http.patch<never, UpdatePreferencesInputBody>(
      preferencesPath,
      async ({ request }) => {
        const body = await request.json();
        bodies.push(body);
        stored = patched(stored, body);
        return HttpResponse.json(stored);
      },
    ),
  );
  return bodies;
}
