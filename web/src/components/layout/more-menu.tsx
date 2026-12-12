import { Link, useMatchRoute } from "@tanstack/react-router";
import { EllipsisIcon, LogOutIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type { CurrentUser } from "@/api/generated";
import type { NavigationEntry } from "@/components/layout/navigation";
import { useSignOut } from "@/components/layout/sign-out";
import { WarningMark } from "@/components/layout/warning-mark";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface MoreMenuProps {
  user: CurrentUser;
  /** The entries of the menu, in order. */
  entries: readonly NavigationEntry[];
  /** The number of configuration warnings, which an entry may carry. */
  warnings: number;
  /** The classes of the tab that opens the menu. */
  className?: string;
}

/**
 * The last tab of the tab bar, which opens a menu of the entries that have no
 * tab of their own, then the username above Sign out. The tab looks current
 * while the current page belongs to one of its entries, and carries the
 * warning mark of its entries.
 */
export function MoreMenu({
  user,
  entries,
  warnings,
  className,
}: MoreMenuProps) {
  const { t, i18n } = useTranslation();
  const signOut = useSignOut();
  const matchRoute = useMatchRoute();
  const holdsCurrentPage = entries.some(
    (entry) => matchRoute({ to: entry.to, fuzzy: true }) !== false,
  );
  const marked = entries.some((entry) => entry.warningMark);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={className}
        data-status={holdsCurrentPage ? "active" : undefined}
      >
        <EllipsisIcon aria-hidden className="size-5" />
        <span className="max-w-full truncate">{t("nav.more")}</span>
        {marked && (
          <WarningMark
            count={warnings}
            // Beside the icon, as a badge.
            className="absolute top-1.5 left-1/2 ml-2 size-3.5"
          />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="end"
        className="w-64 max-w-[calc(100vw-2rem)]"
      >
        {entries.map((entry) => (
          <DropdownMenuItem
            key={entry.to}
            asChild
            className="min-h-11 data-[status=active]:font-semibold"
          >
            <Link to={entry.to} activeOptions={{ exact: entry.exact ?? false }}>
              <entry.icon aria-hidden />
              {entry.label(t)}
              {entry.warningMark && <WarningMark count={warnings} />}
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="truncate text-sm text-foreground">
          {user.username}
        </DropdownMenuLabel>
        <DropdownMenuItem
          className="min-h-11"
          disabled={signOut.isPending}
          onSelect={(event) => {
            // The menu stays open until the app leaves the page.
            event.preventDefault();
            signOut.mutate({});
          }}
        >
          <LogOutIcon aria-hidden />
          {t("nav.signOut")}
        </DropdownMenuItem>
        {signOut.isError && (
          <p role="alert" className="px-2 py-1.5 text-sm text-destructive">
            {errorMessage(signOut.error, i18n)}
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
