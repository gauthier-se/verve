import { http, HttpResponse } from "msw";

import type { EffectiveHeartRate } from "@/api/generated";
import { server } from "@/test/server";

/** The path of the effective heart rate values of the user of the session. */
export const heartRatePath = "/api/v1/account/heart-rate";

/**
 * The effective values of a user without a date of birth, a manual value or
 * a heart rate sample: no maximum, no resting heart rate, and no zones.
 */
export const noHeartRate: EffectiveHeartRate = {
  maxHeartRate: null,
  restingHeartRate: null,
  zoneMethod: "percent_max",
  zones: null,
  suggestedMaxHeartRate: null,
};

/**
 * The effective values of a user born in 1980 with resting heart rate
 * samples, with the default settings: the Tanaka estimate, the median of
 * the last 30 days, and the zones in percent of the maximum.
 */
export const estimatedHeartRate: EffectiveHeartRate = {
  maxHeartRate: { value: 177, origin: "estimated" },
  restingHeartRate: { value: 52, origin: "median" },
  zoneMethod: "percent_max",
  zones: [89, 106, 124, 142, 159],
  suggestedMaxHeartRate: null,
};

/**
 * Answers GET /api/v1/account/heart-rate with `answers` in order, the last
 * one to every later request, and returns the number of requests so far.
 */
export function answerHeartRate(
  ...answers: [EffectiveHeartRate, ...EffectiveHeartRate[]]
) {
  const requests = { count: 0 };
  server.use(
    http.get(heartRatePath, () => {
      const answer = answers[Math.min(requests.count, answers.length - 1)];
      requests.count++;
      return HttpResponse.json(answer);
    }),
  );
  return requests;
}
