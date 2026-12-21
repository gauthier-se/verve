import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { isUnauthorized } from "@/api/errors";
import {
  getCurrentUserOptions,
  getSetupStatusOptions,
} from "@/api/generated/@tanstack/react-query.gen";
import { ImportBanner } from "@/components/import-banner";
import { UploadProvider } from "@/components/imports/upload-provider";
import { TimezoneBanner } from "@/components/timezone-banner";
import { TimezoneDialog } from "@/components/timezone-dialog";

/**
 * The pathless parent of every route that needs a session. It puts the user
 * of the session in the route context, from the query cache when it holds
 * them, and without a session goes to the login page with the current URL as
 * the target, or to the setup page while the instance has no account. Its
 * pages hold the upload of an export, which continues from page to page,
 * show a banner while an import of the user runs, ask a user without a
 * timezone to confirm one, and offer the zone of the browser once it has
 * differed from the timezone of the user for 24 hours.
 */
export const Route = createFileRoute("/_authenticated")({
  beforeLoad: async ({ context: { queryClient }, location }) => {
    try {
      return {
        user: await queryClient.query({
          ...getCurrentUserOptions(),
          staleTime: "static",
        }),
      };
    } catch (error) {
      if (!isUnauthorized(error)) {
        throw error;
      }
    }

    const setup = await queryClient.query(getSetupStatusOptions());
    if (setup.required) {
      throw redirect({ to: "/setup" });
    }
    throw redirect({ to: "/login", search: { redirect: location.href } });
  },
  component: Authenticated,
});

function Authenticated() {
  const { user } = Route.useRouteContext();

  return (
    <UploadProvider>
      <ImportBanner />
      <TimezoneBanner user={user} />
      <Outlet />
      <TimezoneDialog user={user} />
    </UploadProvider>
  );
}
