import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import { type CurrentUser, updatePreferences } from "@/api/generated";
import {
  getCurrentUserQueryKey,
  getPreferencesOptions,
  getPreferencesQueryKey,
} from "@/api/generated/@tanstack/react-query.gen";
import { browserWeekStart } from "@/lib/week-start";

/** The timezone of the browser, as an IANA name such as Europe/Paris. */
export function browserTimezone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Writes `timezone` into the cached user of the session, from which the app
 * knows whether to ask for a timezone, and the pages read the zone of their
 * dates.
 */
export function cacheSessionTimezone(
  queryClient: QueryClient,
  timezone: string | null,
) {
  queryClient.setQueryData<CurrentUser>(
    getCurrentUserQueryKey(),
    (current) => current && { ...current, timezone },
  );
}

/**
 * The mutation that stores the timezone that it is given as the one of the
 * user of the session, with the week start of the browser locale when they
 * have none, since the server never sees the locale (FR-4 of
 * user-preferences-and-profile.md). It then writes the preferences that the
 * API answers into the cache, and the timezone into the cached user, so that
 * the app does not ask for it again, and calls `onStored` when given.
 */
export function useUpdateTimezone(onStored?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (timezone: string) => {
      // The preferences as the server has them now, and not as the page
      // loaded them: another device may have stored a week start since.
      const { weekStart } = await queryClient.query(getPreferencesOptions());
      const { data } = await updatePreferences({
        body:
          weekStart === null
            ? { timezone, weekStart: browserWeekStart() }
            : { timezone },
        throwOnError: true,
      });
      return data;
    },
    onSuccess: (preferences) => {
      queryClient.setQueryData(getPreferencesQueryKey(), preferences);
      cacheSessionTimezone(queryClient, preferences.timezone);
      onStored?.();
    },
  });
}

/**
 * The mutation of `useUpdateTimezone` for the pages of a session, which read
 * the timezone from the user in the route context: once the timezone is
 * stored, the router loads the current page again from the cached user, so
 * that its dates show in the new zone at once. Setup does without it: loading
 * its page again once the admin exists would leave it for the login page.
 */
export function useUpdateSessionTimezone(onStored?: () => void) {
  const router = useRouter();
  return useUpdateTimezone(() => {
    void router.invalidate();
    onStored?.();
  });
}
