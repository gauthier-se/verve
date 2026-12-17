import { type QueryClient, useQuery } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  Outlet,
  useMatch,
} from "@tanstack/react-router";

import { getPreferencesOptions } from "@/api/generated/@tanstack/react-query.gen";
import { metaQueryOptions } from "@/api/meta";
import { AppLayout } from "@/components/layout/app-layout";
import { NotFound } from "@/components/not-found";
import { ConnectionGate } from "@/components/status/connection-gate";
import { useAppLanguage } from "@/i18n/use-app-language";
import { useVersionWatch } from "@/lib/version-watch";
import { useTheme } from "@/theme/theme";

export interface RouterContext {
  queryClient: QueryClient;
  /**
   * Reads the secret that the link of the current page carries in its
   * fragment, and removes the fragment from the address bar.
   */
  readFragmentSecret: () => string | undefined;
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: Root,
  notFoundComponent: NotFound,
});

function Root() {
  const { data: meta } = useQuery(metaQueryOptions());
  useVersionWatch(meta?.version);
  // The user of the session, while a page that needs one is shown.
  const user = useMatch({
    from: "/_authenticated",
    shouldThrow: false,
    select: (match) => match.context.user,
  });
  // The preferences of the user of the session: a page without a session,
  // such as the login page once they signed out, has none.
  const { data: preferences } = useQuery({
    ...getPreferencesOptions(),
    enabled: user !== undefined,
  });
  const sessionPreferences = user === undefined ? undefined : preferences;
  useAppLanguage({
    preference: sessionPreferences?.language,
    defaultLanguage: meta?.defaultLanguage,
  });
  useTheme(
    user === undefined
      ? { session: false }
      : { session: true, theme: preferences?.theme },
  );

  return (
    <ConnectionGate>
      <AppLayout user={user}>
        <Outlet />
      </AppLayout>
    </ConnectionGate>
  );
}
