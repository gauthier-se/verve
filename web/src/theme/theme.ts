import { useLayoutEffect } from "react";

import type { Preferences } from "@/api/generated";

/** The theme preference of a user: null shows the system preference, as `system` does. */
export type ThemePreference = Preferences["theme"];

/** A color scheme that the app shows, and that a system prefers. */
export type ColorScheme = "light" | "dark";

/** The media query of a system that prefers the dark color scheme. */
export const darkSchemeQuery = "(prefers-color-scheme: dark)";

/**
 * Where the web app keeps the last theme of the session, `light`, `dark` or
 * `system`, which `public/theme.js` shows before the first render. It is only
 * a cache of the preference.
 */
export const lastThemeKey = "verve.theme";

/**
 * What the theme of a page comes from: on a page of a session, its theme
 * preference, undefined until the preferences load. A page without a session
 * has none.
 */
export type ThemeSource =
  { session: false } | { session: true; theme: ThemePreference | undefined };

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
function applyTheme(theme: ThemePreference): () => void {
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
 * Runs `access` to local storage, which can throw, as in a private window:
 * the theme then goes without the last one, as before the first login.
 */
function tryStorage<T>(access: () => T, fallback: T): T {
  try {
    return access();
  } catch {
    return fallback;
  }
}

/** The last theme of the session, or null without a valid one. */
function lastTheme(): ThemePreference {
  const theme = tryStorage(() => localStorage.getItem(lastThemeKey), null);
  return theme === "light" || theme === "dark" || theme === "system"
    ? theme
    : null;
}

/** Keeps `theme` as the last theme of the session. */
function keepLastTheme(theme: ThemePreference) {
  tryStorage(() => {
    localStorage.setItem(lastThemeKey, theme ?? "system");
  }, undefined);
}

/** Forgets the last theme of the session, once it ends. */
export function forgetLastTheme() {
  tryStorage(() => {
    localStorage.removeItem(lastThemeKey);
  }, undefined);
}

/**
 * Shows the theme of `source` before the browser paints the page (FR-6 of
 * user-preferences-and-profile.md): on a page of a session, the theme
 * preference, kept as the last theme of the session, and the last theme of
 * the session until the preferences load. The theme `system`, no preference
 * and a page without a session follow the system preference.
 */
export function useTheme(source: ThemeSource) {
  const theme = source.session ? source.theme : null;

  useLayoutEffect(() => {
    if (theme === undefined) {
      return applyTheme(lastTheme());
    }
    if (source.session) {
      keepLastTheme(theme);
    }
    return applyTheme(theme);
  }, [source.session, theme]);
}
