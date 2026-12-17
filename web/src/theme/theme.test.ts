import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { stubColorScheme } from "@/test/color-scheme";
import {
  type ColorScheme,
  forgetLastTheme,
  lastThemeKey,
  type ThemePreference,
  type ThemeSource,
  useTheme,
} from "@/theme/theme";

/** Makes local storage throw on every access, as in a private window. */
function denyStorage() {
  const denied = () => {
    throw new DOMException("The storage is not available.", "SecurityError");
  };
  for (const method of ["getItem", "setItem", "removeItem"] as const) {
    vi.spyOn(Storage.prototype, method).mockImplementation(denied);
  }
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
}

/** The theme that `<html>` shows: its class dark and its color-scheme. */
function shownTheme() {
  const html = document.documentElement;
  return {
    dark: html.classList.contains("dark"),
    colorScheme: html.style.colorScheme,
  };
}

const dark = { dark: true, colorScheme: "dark" };
const light = { dark: false, colorScheme: "light" };

/** The source of a page of a session whose preferences loaded with `theme`. */
function loaded(theme: ThemePreference): ThemeSource {
  return { session: true, theme };
}

/** The source of a page of a session whose preferences are loading. */
const loading: ThemeSource = { session: true, theme: undefined };

/** The source of a page without a session. */
const noSession: ThemeSource = { session: false };

function renderTheme(source: ThemeSource) {
  return renderHook(
    (props: { source: ThemeSource }) => {
      useTheme(props.source);
    },
    { initialProps: { source } },
  );
}

describe("useTheme", () => {
  it.each<{
    given: string;
    source: ThemeSource;
    system: ColorScheme;
    expected: typeof dark;
  }>([
    {
      given: "the theme light",
      source: loaded("light"),
      system: "dark",
      expected: light,
    },
    {
      given: "the theme dark",
      source: loaded("dark"),
      system: "light",
      expected: dark,
    },
    {
      given: "the theme system",
      source: loaded("system"),
      system: "dark",
      expected: dark,
    },
    {
      given: "the theme system",
      source: loaded("system"),
      system: "light",
      expected: light,
    },
    {
      given: "no theme preference",
      source: loaded(null),
      system: "dark",
      expected: dark,
    },
    {
      given: "no theme preference",
      source: loaded(null),
      system: "light",
      expected: light,
    },
    {
      given: "a page without a session",
      source: noSession,
      system: "dark",
      expected: dark,
    },
    {
      given: "a page without a session",
      source: noSession,
      system: "light",
      expected: light,
    },
  ])(
    "given $given and a $system system, then <html> shows it",
    ({ source, system, expected }) => {
      stubColorScheme(system);

      renderTheme(source);

      expect(shownTheme()).toEqual(expected);
    },
  );

  it.each<{ given: string; source: ThemeSource }>([
    { given: "the theme system", source: loaded("system") },
    { given: "no theme preference", source: loaded(null) },
    { given: "a page without a session", source: noSession },
  ])(
    "given $given, when the system preference changes while the app is open, then <html> follows it",
    ({ source }) => {
      const system = stubColorScheme("light");
      renderTheme(source);

      act(() => {
        system.change("dark");
      });
      expect(shownTheme()).toEqual(dark);

      act(() => {
        system.change("light");
      });
      expect(shownTheme()).toEqual(light);
    },
  );

  it.each<{ theme: "light" | "dark"; expected: typeof dark }>([
    { theme: "light", expected: light },
    { theme: "dark", expected: dark },
  ])(
    "given the theme $theme, when the system preference changes, then <html> keeps it",
    ({ theme, expected }) => {
      const system = stubColorScheme(theme === "dark" ? "light" : "dark");
      renderTheme(loaded(theme));

      act(() => {
        system.change(theme === "dark" ? "dark" : "light");
        system.change(theme === "dark" ? "light" : "dark");
      });

      expect(shownTheme()).toEqual(expected);
    },
  );

  it("given the theme system, when the user chooses dark, then a change of the system preference no longer changes it", () => {
    const system = stubColorScheme("light");
    const { rerender } = renderTheme(loaded("system"));
    expect(shownTheme()).toEqual(light);

    rerender({ source: loaded("dark") });
    expect(shownTheme()).toEqual(dark);
    act(() => {
      system.change("dark");
      system.change("light");
    });

    expect(shownTheme()).toEqual(dark);
  });
});

describe("last theme of the session", () => {
  it.each<{ theme: ThemePreference; stored: string }>([
    { theme: "dark", stored: "dark" },
    { theme: "light", stored: "light" },
    { theme: "system", stored: "system" },
    { theme: null, stored: "system" },
  ])(
    "given the preferences of the session load with the theme $theme, then the app keeps $stored as the last theme of the session",
    ({ theme, stored }) => {
      renderTheme(loaded(theme));

      expect(localStorage.getItem(lastThemeKey)).toBe(stored);
    },
  );

  it("given the theme changes, then the app keeps the new one as the last theme of the session", () => {
    const { rerender } = renderTheme(loaded("dark"));

    rerender({ source: loaded("light") });

    expect(localStorage.getItem(lastThemeKey)).toBe("light");
  });

  it.each<{ last: string | null; system: ColorScheme; expected: typeof dark }>([
    { last: "dark", system: "light", expected: dark },
    { last: "light", system: "dark", expected: light },
    { last: "system", system: "dark", expected: dark },
    { last: null, system: "dark", expected: dark },
    { last: null, system: "light", expected: light },
  ])(
    "given the last theme $last of the session and a $system system, while the preferences of the session load, then <html> shows the last theme, else the system preference",
    ({ last, system, expected }) => {
      if (last !== null) {
        localStorage.setItem(lastThemeKey, last);
      }
      stubColorScheme(system);

      renderTheme(loading);

      expect(shownTheme()).toEqual(expected);
      expect(localStorage.getItem(lastThemeKey)).toBe(last);
    },
  );

  it("given the last theme dark and a light system, when a page without a session shows, then it follows the system preference and keeps the entry", () => {
    localStorage.setItem(lastThemeKey, "dark");
    stubColorScheme("light");

    renderTheme(noSession);

    expect(shownTheme()).toEqual(light);
    expect(localStorage.getItem(lastThemeKey)).toBe("dark");
  });

  it.each<{ given: string; source: ThemeSource; expected: typeof dark }>([
    { given: "the theme light", source: loaded("light"), expected: light },
    {
      given: "preferences that are loading",
      source: loading,
      expected: dark,
    },
  ])(
    "given local storage that throws, as in a private window, a dark system and $given, then <html> shows the theme without the last one",
    ({ source, expected }) => {
      stubColorScheme("dark");
      denyStorage();

      renderTheme(source);

      expect(shownTheme()).toEqual(expected);
    },
  );

  it("given local storage that throws, as in a private window, when the session ends, then the app goes on", () => {
    denyStorage();

    expect(() => {
      forgetLastTheme();
    }).not.toThrow();
  });

  it("given a last theme, when the session ends, then the app forgets it", () => {
    localStorage.setItem(lastThemeKey, "dark");

    forgetLastTheme();

    expect(localStorage.getItem(lastThemeKey)).toBeNull();
  });
});
