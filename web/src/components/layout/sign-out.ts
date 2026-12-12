import { useMutation } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import { logoutMutation } from "@/api/generated/@tanstack/react-query.gen";
import { leaveSession } from "@/lib/session";

/**
 * Signs the user out: ends the session on the server, then leaves it in the
 * app. A sign out that fails keeps the user on the page with its error, since
 * the session may still be valid.
 */
export function useSignOut() {
  const router = useRouter();
  return useMutation({
    ...logoutMutation(),
    onSuccess: () => leaveSession(router),
  });
}
