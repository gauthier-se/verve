import { http, HttpResponse } from "msw";

import type { Preferences } from "@/api/generated";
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
