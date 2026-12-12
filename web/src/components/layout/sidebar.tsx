import { Link } from "@tanstack/react-router";
import { LogOutIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type { CurrentUser } from "@/api/generated";
import { arrangeNavigation } from "@/components/layout/navigation";
import { useSignOut } from "@/components/layout/sign-out";
import { WarningMark } from "@/components/layout/warning-mark";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const entryClassName =
  "flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 data-[status=active]:bg-muted data-[status=active]:text-foreground [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

interface SidebarProps {
  user: CurrentUser;
  /** The number of configuration warnings, which an entry may carry. */
  warnings: number;
  className?: string;
}

/**
 * The navigation of a wide screen: the entries of the user, which mark the
 * current page or the page it belongs to, then the username above Sign out.
 */
export function Sidebar({ user, warnings, className }: SidebarProps) {
  const { t, i18n } = useTranslation();
  const signOut = useSignOut();
  const { sidebar } = arrangeNavigation(user.role);

  return (
    <nav
      aria-label={t("nav.main")}
      className={cn("flex w-56 shrink-0 flex-col gap-4", className)}
    >
      <ul className="flex flex-col gap-1">
        {sidebar.map((entry) => (
          <li key={entry.to}>
            <Link
              to={entry.to}
              activeOptions={{ exact: entry.exact ?? false }}
              className={entryClassName}
            >
              <entry.icon aria-hidden />
              {entry.label(t)}
              {entry.warningMark && <WarningMark count={warnings} />}
            </Link>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-1 border-t pt-4">
        <p className="truncate px-3 text-sm text-foreground">{user.username}</p>
        <Button
          variant="ghost"
          size="lg"
          className="min-h-11 justify-start gap-2.5 px-3 text-muted-foreground"
          disabled={signOut.isPending}
          onClick={() => {
            signOut.mutate({});
          }}
        >
          <LogOutIcon aria-hidden />
          {t("nav.signOut")}
        </Button>
        {signOut.isError && (
          <p role="alert" className="px-3 text-sm text-destructive">
            {errorMessage(signOut.error, i18n)}
          </p>
        )}
      </div>
    </nav>
  );
}
