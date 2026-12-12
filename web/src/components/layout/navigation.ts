import type { LinkProps } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import {
  HouseIcon,
  type LucideIcon,
  SettingsIcon,
  ShieldIcon,
  UploadIcon,
} from "lucide-react";

import type { CurrentUser } from "@/api/generated";

/** An entry of the navigation of the app: a page, or the section of pages it opens. */
export interface NavigationEntry {
  to: NonNullable<LinkProps["to"]>;
  /**
   * The translated name of the entry. Each key is written out with `t`, so
   * that the extraction of the translations finds it.
   */
  label: (t: TFunction) => string;
  /** The icon of the entry, as decoration beside its name. */
  icon: LucideIcon;
  /** Where a phone shows the entry: as a tab of its own, or in More. */
  place: "tab" | "more";
  /**
   * Whether the entry marks only its own page, as Today does at `/`, rather
   * than the pages below it as well.
   */
  exact?: boolean;
  /** Whether only an admin sees the entry. */
  adminOnly?: boolean;
  /**
   * Whether the entry carries the mark of the configuration warnings, which
   * reads the status of the instance: for an entry for admins only.
   */
  warningMark?: boolean;
}

/**
 * The entries of the navigation, which the tab bar of a phone, its More menu
 * and the sidebar of a wide screen all show. The pages of later milestones
 * join it as tabs, after Today.
 */
export const navigationEntries: readonly NavigationEntry[] = [
  {
    to: "/",
    label: (t) => t("nav.today"),
    icon: HouseIcon,
    place: "tab",
    exact: true,
  },
  {
    to: "/imports",
    label: (t) => t("nav.imports"),
    icon: UploadIcon,
    place: "more",
  },
  {
    to: "/settings",
    label: (t) => t("nav.settings"),
    icon: SettingsIcon,
    place: "more",
  },
  {
    to: "/admin",
    label: (t) => t("nav.admin"),
    icon: ShieldIcon,
    place: "more",
    adminOnly: true,
    warningMark: true,
  },
];

/** The entries of the navigation that a user sees, by where they show them. */
export interface Navigation {
  /** The tabs of the tab bar, before More. */
  tabs: NavigationEntry[];
  /** The items of the More menu. */
  more: NavigationEntry[];
  /** The entries of the sidebar: the tabs, then the items of More. */
  sidebar: NavigationEntry[];
}

/**
 * Arranges `entries` for a user of `role`: the entries for admins only are
 * left out for a member, and the others keep their order within their place.
 */
export function arrangeNavigation(
  role: CurrentUser["role"],
  entries: readonly NavigationEntry[] = navigationEntries,
): Navigation {
  const visible = entries.filter(
    (entry) => !entry.adminOnly || role === "admin",
  );
  const tabs = visible.filter((entry) => entry.place === "tab");
  const more = visible.filter((entry) => entry.place === "more");
  return { tabs, more, sidebar: [...tabs, ...more] };
}
