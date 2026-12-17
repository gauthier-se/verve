import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { stubColorScheme } from "@/test/color-scheme";
import {
  type ColorScheme,
  type ThemePreference,
  useTheme,
} from "@/theme/theme";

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

describe("useTheme", () => {
  it.each<{
    theme: ThemePreference | undefined;
    system: ColorScheme;
    expected: typeof dark;
  }>([
    { theme: "light", system: "dark", expected: light },
    { theme: "dark", system: "light", expected: dark },
    { theme: "system", system: "dark", expected: dark },
    { theme: "system", system: "light", expected: light },
    { theme: null, system: "dark", expected: dark },
    { theme: null, system: "light", expected: light },
    { theme: undefined, system: "dark", expected: dark },
    { theme: undefined, system: "light", expected: light },
  ])(
    "given the theme $theme and a $system system, then <html> shows it",
    ({ theme, system, expected }) => {
      stubColorScheme(system);

      renderHook(() => {
        useTheme(theme);
      });

      expect(shownTheme()).toEqual(expected);
    },
  );

  it.each<ThemePreference | undefined>(["system", null, undefined])(
    "given the theme %s, when the system preference changes while the app is open, then <html> follows it",
    (theme) => {
      const system = stubColorScheme("light");
      renderHook(() => {
        useTheme(theme);
      });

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

  it.each<{ theme: ThemePreference; expected: typeof dark }>([
    { theme: "light", expected: light },
    { theme: "dark", expected: dark },
  ])(
    "given the theme $theme, when the system preference changes, then <html> keeps it",
    ({ theme, expected }) => {
      const system = stubColorScheme(theme === "dark" ? "light" : "dark");
      renderHook(() => {
        useTheme(theme);
      });

      act(() => {
        system.change(theme === "dark" ? "dark" : "light");
        system.change(theme === "dark" ? "light" : "dark");
      });

      expect(shownTheme()).toEqual(expected);
    },
  );

  it("given the theme system, when the user chooses dark, then a change of the system preference no longer changes it", () => {
    const system = stubColorScheme("light");
    const { rerender } = renderHook(
      ({ theme }: { theme: ThemePreference }) => {
        useTheme(theme);
      },
      { initialProps: { theme: "system" } },
    );
    expect(shownTheme()).toEqual(light);

    rerender({ theme: "dark" });
    expect(shownTheme()).toEqual(dark);
    act(() => {
      system.change("dark");
      system.change("light");
    });

    expect(shownTheme()).toEqual(dark);
  });
});
