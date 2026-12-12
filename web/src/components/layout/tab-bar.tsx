import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import type { CurrentUser } from "@/api/generated";
import { MoreMenu } from "@/components/layout/more-menu";
import { arrangeNavigation } from "@/components/layout/navigation";
import { cn } from "@/lib/utils";

const tabClassName =
  "relative flex min-h-14 w-full flex-col items-center justify-center gap-0.5 px-1 text-xs font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset data-[status=active]:text-foreground [&_svg]:shrink-0";

interface TabBarProps {
  user: CurrentUser;
  /** The number of configuration warnings, which More may carry. */
  warnings: number;
  className?: string;
}

/**
 * The navigation of a phone, at the bottom of the screen: a tab for each
 * entry that has one, which marks the current page, then More, which opens
 * the other entries. It keeps clear of the bottom safe area of the screen.
 */
export function TabBar({ user, warnings, className }: TabBarProps) {
  const { t } = useTranslation();
  const { tabs, more } = arrangeNavigation(user.role);

  return (
    <nav
      aria-label={t("nav.tabBar")}
      className={cn(
        "z-40 border-t bg-background pb-[env(safe-area-inset-bottom)]",
        className,
      )}
    >
      <ul className="flex">
        {tabs.map((entry) => (
          <li key={entry.to} className="min-w-0 flex-1">
            <Link
              to={entry.to}
              activeOptions={{ exact: entry.exact ?? false }}
              className={tabClassName}
            >
              <entry.icon aria-hidden className="size-5" />
              <span className="max-w-full truncate">{entry.label(t)}</span>
            </Link>
          </li>
        ))}
        <li className="min-w-0 flex-1">
          <MoreMenu
            user={user}
            entries={more}
            warnings={warnings}
            className={tabClassName}
          />
        </li>
      </ul>
    </nav>
  );
}
