import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { CurrentUser } from "@/api/generated";
import { metaQueryOptions } from "@/api/meta";
import { useConfigWarnings } from "@/components/admin/config-warnings";
import { Sidebar } from "@/components/layout/sidebar";
import { TabBar } from "@/components/layout/tab-bar";
import { cn } from "@/lib/utils";

const containerClassName = "mx-auto w-full px-4";

interface AppLayoutProps {
  /** The user of the session, on the pages that need one. */
  user?: CurrentUser | undefined;
  children: ReactNode;
}

/**
 * The frame of every page: a header with the product name, the page, and a
 * footer with the version of the server once it is known. With the user of a
 * session, the frame also shows the navigation: a tab bar at the bottom of a
 * phone, and a sidebar beside the page on a wide screen. Its admin entries
 * carry a mark while the configuration has warnings.
 */
export function AppLayout({ user, children }: AppLayoutProps) {
  const { data: meta } = useQuery(metaQueryOptions());
  const warnings = useConfigWarnings(user?.role === "admin").length;
  // The sidebar takes its width from the frame, so that the page keeps the
  // width it has without it.
  const widthClassName = user ? "max-w-7xl" : "max-w-5xl";

  return (
    // The frame keeps clear of the safe areas on the sides of a phone in
    // landscape, which the page covers with viewport-fit=cover.
    <div className="flex min-h-svh flex-col pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
      <header className="border-b">
        <div
          className={cn(
            containerClassName,
            widthClassName,
            "flex min-h-14 items-center",
          )}
        >
          {/* The brand name is not translated. */}
          <Link
            to="/"
            className="inline-flex min-h-11 items-center font-heading text-lg font-semibold"
          >
            Verve
          </Link>
        </div>
      </header>
      <div
        className={cn(containerClassName, widthClassName, "flex flex-1 gap-8")}
      >
        {user && (
          <Sidebar
            user={user}
            warnings={warnings}
            className="hidden py-6 md:sticky md:top-0 md:flex md:max-h-svh md:self-start md:overflow-y-auto"
          />
        )}
        {/* min-w-0 lets a wide child, such as a table, scroll on its own. */}
        <main className="min-w-0 flex-1 py-6">{children}</main>
      </div>
      <footer className="border-t">
        <p
          className={cn(
            containerClassName,
            widthClassName,
            "py-4 text-sm text-muted-foreground",
          )}
        >
          Verve{meta && ` ${meta.version}`}
        </p>
      </footer>
      {user && (
        // Last in the frame and sticky, it stays at the bottom of the screen,
        // and the end of the page scrolls above it rather than behind it.
        <TabBar
          user={user}
          warnings={warnings}
          className="sticky bottom-0 md:hidden"
        />
      )}
    </div>
  );
}
