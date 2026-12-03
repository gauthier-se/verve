import { screen, within } from "@testing-library/react";

import type { CurrentUser } from "@/api/generated";
import { renderRoute } from "@/test/render";
import { fakeAuth, server } from "@/test/server";

/** A page that the navigation of a section lists, by its name and path. */
export interface SectionPage {
  name: string;
  path: string;
}

/**
 * Opens `path` with a session of `user`, once the navigation named
 * `navigation` shows, and returns that navigation with the rendered router.
 */
export async function openSection(
  user: CurrentUser,
  path: string,
  navigation: string,
) {
  server.use(...fakeAuth({ user, signedIn: true }));
  const rendered = renderRoute(path);
  const nav = await screen.findByRole("navigation", { name: navigation });
  return { ...rendered, nav };
}

/** The pages that the links of `nav` lead to, in their order. */
export function linkedPages(nav: HTMLElement): SectionPage[] {
  return within(nav)
    .getAllByRole("link")
    .map((link) => ({
      name: link.textContent,
      path: link.getAttribute("href") ?? "",
    }));
}

/** The names of the links of `nav` that mark the current page. */
export function currentPages(nav: HTMLElement): string[] {
  return within(nav)
    .getAllByRole("link")
    .filter((link) => link.getAttribute("aria-current") === "page")
    .map((link) => link.textContent);
}
