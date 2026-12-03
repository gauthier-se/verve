import { type QueryClient, useQuery } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  Outlet,
  useMatch,
} from "@tanstack/react-router";

import { metaQueryOptions } from "@/api/meta";
import { AppLayout } from "@/components/layout/app-layout";
import { NotFound } from "@/components/not-found";
import { ConnectionGate } from "@/components/status/connection-gate";
import { useVersionWatch } from "@/lib/version-watch";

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

  return (
    <ConnectionGate>
      <AppLayout user={user}>
        <Outlet />
      </AppLayout>
    </ConnectionGate>
  );
}
