import { Link, type LinkProps, useMatchRoute } from "@tanstack/react-router";
import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const sideLinkClassName =
  "flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 data-[status=active]:bg-muted data-[status=active]:text-foreground";

/** A page of a section, as its navigation lists it. */
export interface SectionPage {
  to: NonNullable<LinkProps["to"]>;
  /** The translated name of the page. */
  label: string;
}

interface SectionLayoutProps {
  /** The translated name of the section, which names its navigation. */
  label: string;
  /** The pages of the section, in the order of its navigation. */
  pages: readonly SectionPage[];
  children: ReactNode;
}

/**
 * The frame of the pages of a section, such as the settings: a navigation
 * that lists the pages of the section and marks the current one, then the
 * page. The navigation is a side list on a wide screen, and a menu at the top
 * of the page on a phone, named after the current page. A page below one of
 * the pages marks that page.
 */
export function SectionLayout({ label, pages, children }: SectionLayoutProps) {
  const matchRoute = useMatchRoute();
  const current = pages.find(
    (page) => matchRoute({ to: page.to, fuzzy: true }) !== false,
  );

  return (
    <div className="flex flex-col gap-6 md:flex-row md:items-start md:gap-8">
      <nav aria-label={label} className="md:w-56 md:shrink-0">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="lg"
              className="min-h-11 w-full justify-between px-3 md:hidden"
            >
              <span className="truncate">{current?.label ?? label}</span>
              <ChevronDownIcon aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {pages.map((page) => (
              <DropdownMenuItem
                key={page.label}
                asChild
                className="min-h-11 data-[status=active]:font-semibold"
              >
                <Link to={page.to}>{page.label}</Link>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <ul className="hidden flex-col gap-1 md:flex">
          {pages.map((page) => (
            <li key={page.label}>
              <Link to={page.to} className={sideLinkClassName}>
                {page.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {/* min-w-0 lets a wide child, such as a table, scroll on its own. */}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
