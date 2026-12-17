import { useLayoutEffect } from "react";

import type { Preferences } from "@/api/generated";

/** The theme preference of a user: null shows the system preference, as `system` does. */
export type ThemePreference = Preferences["theme"];

/** A color scheme that the app shows, and that a system prefers. */
export type ColorScheme = "light" | "dark";

/** The media query of a system that prefers the dark color scheme. */
export const darkSchemeQuery = "(prefers-color-scheme: dark)";

/**
 * Shows `scheme`: the class dark on `<html>` switches the colors of the
 * stylesheet and the Tailwind dark variant, and its color-scheme the controls
 * and scrollbars of the browser.
 */
function showColorScheme(scheme: ColorScheme) {
  const html = document.documentElement;
  html.classList.toggle("dark", scheme === "dark");
  html.style.colorScheme = scheme;
}

/** The color scheme that a media query list of `darkSchemeQuery` gives. */
function systemScheme({ matches }: { matches: boolean }): ColorScheme {
  return matches ? "dark" : "light";
}

/**
 * Shows `theme`: light or dark whatever the system preference, and otherwise
 * the system preference (`prefers-color-scheme`), following its changes until
 * the returned function stops it.
 */
function applyTheme(theme: ThemePreference | undefined): () => void {
  if (theme === "light" || theme === "dark") {
    showColorScheme(theme);
    return () => undefined;
  }
  const system = window.matchMedia(darkSchemeQuery);
  showColorScheme(systemScheme(system));
  const onChange = (event: MediaQueryListEvent) => {
    showColorScheme(systemScheme(event));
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
