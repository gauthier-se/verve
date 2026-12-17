import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import type { CurrentUser } from "@/api/generated";
import {
  getCurrentUserQueryKey,
  updatePreferencesMutation,
} from "@/api/generated/@tanstack/react-query.gen";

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
 * The mutation that stores the timezone of the user of the session, then
 * writes it into their cached user, so that the app does not ask for it
 * again, and calls `onStored` when given.
 */
export function useUpdateTimezone(onStored?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    ...updatePreferencesMutation(),
    onSuccess: ({ timezone }) => {
      cacheSessionTimezone(queryClient, timezone);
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
