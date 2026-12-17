import { useLayoutEffect } from "react";

import type { Preferences } from "@/api/generated";

/** The theme preference of a user: null shows the system preference, as `system` does. */
export type ThemePreference = Preferences["theme"];

/** The media query of a dark system preference. */
const darkQuery = "(prefers-color-scheme: dark)";

/**
 * Shows the dark or the light theme: the class dark on `<html>` switches the
 * colors of the stylesheet and the Tailwind dark variant, and its
 * color-scheme the controls and scrollbars of the browser.
 */
function show(dark: boolean) {
  const html = document.documentElement;
  html.classList.toggle("dark", dark);
  html.style.colorScheme = dark ? "dark" : "light";
}

/**
 * Shows `theme`: light or dark whatever the system preference, and otherwise
 * the system preference (`prefers-color-scheme`), following its changes until
 * the returned function stops it.
 */
function applyTheme(theme: ThemePreference | undefined): () => void {
  if (theme === "light" || theme === "dark") {
    show(theme === "dark");
    return () => undefined;
  }
  const system = window.matchMedia(darkQuery);
  show(system.matches);
  const onChange = (event: MediaQueryListEvent) => {
    show(event.matches);
  };
  system.addEventListener("change", onChange);
  return () => {
    system.removeEventListener("change", onChange);
  };
}

/**
 * Shows the theme preference `theme` (FR-6 of
 * user-preferences-and-profile.md), or the system preference for `system`,
 * no preference, or a page without a session (undefined), before the browser
 * paints the page.
 */
export function useTheme(theme: ThemePreference | undefined) {
  useLayoutEffect(() => applyTheme(theme), [theme]);
}
