import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import {
  getHeartRateQueryKey,
  getPreferencesQueryKey,
  updatePreferencesMutation,
} from "@/api/generated/@tanstack/react-query.gen";
import { cacheSessionTimezone } from "@/lib/timezone";

/**
 * The mutation that saves preferences of the user of the session, then
 * writes the preferences that the API answers into the cache, from which the
 * app shell applies the language and the theme, and the units convert, so
 * that a saved preference applies at once. A saved timezone goes into the
 * cached user too, from which the pages read the zone of their dates, and
 * the router loads the current page again from it, as the first-login
 * dialog does with `useUpdateSessionTimezone()`. Saved heart rate settings
 * refresh the effective heart rate values, which the server computes from
 * them.
 */
export function useSavePreferences() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    ...updatePreferencesMutation(),
    onSuccess: (preferences, { body }) => {
      queryClient.setQueryData(getPreferencesQueryKey(), preferences);
      if (body.heartRate !== undefined) {
        void queryClient.invalidateQueries({
          queryKey: getHeartRateQueryKey(),
        });
      }
      if (body.timezone !== undefined) {
        cacheSessionTimezone(queryClient, preferences.timezone);
        void router.invalidate();
      }
    },
  });
}
