import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";

import {
  type DataDeletionBody,
  type DeletionPeriod,
  type DeletionPreview,
  previewDataDeletion,
} from "@/api/generated";
import { samplesText, workoutsText } from "@/components/sources/labels";
import { formatDate } from "@/i18n/format";

/**
 * What a deletion of `scope` would remove now, from
 * `POST /api/v1/data/delete/preview`, fetched while `enabled`. The preview is
 * a POST, of which the API client generates only a mutation: a query of its
 * own fetches it for each scope, and again each time a dialog asks for it.
 */
export function useDeletionPreview(scope: DataDeletionBody, enabled = true) {
  return useQuery({
    queryKey: ["previewDataDeletion", scope],
    queryFn: async ({ signal }) => {
      const { data } = await previewDataDeletion({
        body: scope,
        signal,
        throwOnError: true,
      });
      return data;
    },
    enabled,
    // Each opening counts the data again.
    gcTime: 0,
  });
}

/**
 * The counts of `preview` with their plural: its samples, its workouts, or
 * both, such as "1,284 samples and 3 workouts".
 */
export function previewDataText(
  t: TFunction,
  { samples, workouts }: DeletionPreview,
  lng: string,
): string {
  const samplesPart = samplesText(t, samples, lng);
  const workoutsPart = workoutsText(t, workouts, lng);
  if (samples === 0) {
    return workoutsPart;
  }
  if (workouts === 0) {
    return samplesPart;
  }
  return t("sources.counts.samplesAndWorkouts", {
    samples: samplesPart,
    workouts: workoutsPart,
  });
}

/**
 * The years in `timeZone` of the start and the end of `period`, the same
 * year when it starts and ends in one.
 */
export function periodYears(
  { start, end }: DeletionPeriod,
  lng: string,
  timeZone: string | null,
) {
  const year = (iso: string) =>
    formatDate(new Date(iso), lng, {
      year: "numeric",
      timeZone: timeZone ?? undefined,
    });
  return { from: year(start), to: year(end) };
}
