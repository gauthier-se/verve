import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import indexHtml from "../../index.html?raw";
import themeScript from "../../public/theme.js?raw";
import { stubColorScheme } from "@/test/color-scheme";
import { type ColorScheme, lastThemeKey } from "@/theme/theme";

/** Runs the script as the browser does, before the bundle. */
function runThemeScript() {
  // An indirect eval runs it in the global scope, as a classic script.
  const evaluate = globalThis.eval;
  evaluate(themeScript);
}

/** Whether `<html>` shows the dark theme, and its color-scheme. */
function shownTheme() {
  const html = document.documentElement;
  return {
    dark: html.classList.contains("dark"),
    colorScheme: html.style.colorScheme,
  };
}

describe("theme script of index.html", () => {
  beforeEach(() => {
    document.documentElement.classList.remove("dark");
    document.documentElement.style.colorScheme = "";
  });

  it.each<{ last: string | null; system: ColorScheme; dark: boolean }>([
    { last: "dark", system: "light", dark: true },
    { last: "light", system: "dark", dark: false },
    { last: "system", system: "dark", dark: true },
    { last: "system", system: "light", dark: false },
    { last: null, system: "dark", dark: true },
    { last: null, system: "light", dark: false },
    { last: "unknown", system: "dark", dark: true },
  ])(
    "given the last theme $last of the session and a $system system, when the page loads, then <html> shows the dark theme: $dark",
    ({ last, system, dark }) => {
      if (last !== null) {
        localStorage.setItem(lastThemeKey, last);
      }
      stubColorScheme(system);

      runThemeScript();

      expect(shownTheme()).toEqual({
        dark,
        colorScheme: dark ? "dark" : "light",
      });
    },
  );

  it("given local storage that throws, as in a private window, and a dark system, when the page loads, then <html> shows the dark theme", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("The storage is not available.", "SecurityError");
    });
    onTestFinished(() => {
      vi.restoreAllMocks();
    });
    stubColorScheme("dark");

    runThemeScript();

    expect(shownTheme()).toEqual({ dark: true, colorScheme: "dark" });
  });

  it("given index.html, then its <head> loads the theme script before the bundle, as a file, since the security policy allows no inline script", () => {
    const page = new DOMParser().parseFromString(indexHtml, "text/html");
    const scripts = Array.from(page.querySelectorAll("script"));
    const themeIndex = scripts.findIndex(
      (script) => script.getAttribute("src") === "/theme.js",
    );
    const bundleIndex = scripts.findIndex(
      (script) => script.getAttribute("type") === "module",
    );

    expect(themeIndex).not.toBe(-1);
    const theme = scripts[themeIndex];
    expect(theme?.parentElement?.tagName).toBe("HEAD");
    expect(theme?.hasAttribute("type")).toBe(false);
    expect(theme?.hasAttribute("defer")).toBe(false);
    expect(theme?.hasAttribute("async")).toBe(false);
    expect(themeIndex).toBeLessThan(bundleIndex);
    expect(scripts.every((script) => script.hasAttribute("src"))).toBe(true);
  });
});
