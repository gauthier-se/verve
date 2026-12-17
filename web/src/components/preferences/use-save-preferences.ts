import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  getPreferencesQueryKey,
  updatePreferencesMutation,
} from "@/api/generated/@tanstack/react-query.gen";

/**
 * The mutation that saves preferences of the user of the session, then
 * writes the preferences that the API answers into the cache, from which the
 * app shell applies the language and the theme, and the units convert, so
 * that a saved preference applies at once.
 */
export function useSavePreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    ...updatePreferencesMutation(),
    onSuccess: (preferences) => {
      queryClient.setQueryData(getPreferencesQueryKey(), preferences);
    },
  });
}
