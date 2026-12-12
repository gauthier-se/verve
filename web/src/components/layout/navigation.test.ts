import { HouseIcon } from "lucide-react";
import { describe, expect, it } from "vitest";

import { initI18n } from "@/i18n";
import {
  arrangeNavigation,
  type NavigationEntry,
  navigationEntries,
} from "@/components/layout/navigation";

/** The names of `entries`, in English. */
async function names(entries: readonly NavigationEntry[]) {
  const i18n = await initI18n();
  await i18n.changeLanguage("en");
  return entries.map((entry) => entry.label(i18n.t));
}

/** A page of a later milestone, such as Explore, that joins the tab bar. */
const explore: NavigationEntry = {
  to: "/imports/xml",
  label: () => "Explore",
  icon: HouseIcon,
  place: "tab",
};

describe("navigation entries", () => {
  it("given a member, then Today is the only tab, and More and the sidebar hold the other entries but Admin", async () => {
    const { tabs, more, sidebar } = arrangeNavigation("member");

    expect(await names(tabs)).toEqual(["Today"]);
    expect(await names(more)).toEqual(["Imports", "Settings"]);
    expect(await names(sidebar)).toEqual(["Today", "Imports", "Settings"]);
    expect(sidebar.map((entry) => entry.to)).toEqual([
      "/",
      "/imports",
      "/settings",
    ]);
  });

  it("given an admin, then More and the sidebar end with Admin, which carries the warning mark", async () => {
    const { tabs, more, sidebar } = arrangeNavigation("admin");

    expect(await names(tabs)).toEqual(["Today"]);
    expect(await names(more)).toEqual([
      "Imports",
      "Settings",
      "Administration",
    ]);
    expect(await names(sidebar)).toEqual([
      "Today",
      "Imports",
      "Settings",
      "Administration",
    ]);
    expect(
      sidebar.filter((entry) => entry.warningMark).map((entry) => entry.to),
    ).toEqual(["/admin"]);
  });

  it("given a page added to the list after Today as a tab, then the tab bar shows it between Today and More, and the sidebar after Today", async () => {
    const [today, ...others] = navigationEntries;
    const entries = [today, explore, ...others].filter(
      (entry) => entry !== undefined,
    );

    const { tabs, more, sidebar } = arrangeNavigation("member", entries);

    expect(await names(tabs)).toEqual(["Today", "Explore"]);
    expect(await names(more)).toEqual(["Imports", "Settings"]);
    expect(await names(sidebar)).toEqual([
      "Today",
      "Explore",
      "Imports",
      "Settings",
    ]);
  });

  it("given a tab placed after the entries of More in the list, then the sidebar still shows the tabs first", async () => {
    const entries = [...navigationEntries, explore];

    const { tabs, sidebar } = arrangeNavigation("member", entries);

    expect(await names(tabs)).toEqual(["Today", "Explore"]);
    expect(await names(sidebar)).toEqual([
      "Today",
      "Explore",
      "Imports",
      "Settings",
    ]);
  });
});
