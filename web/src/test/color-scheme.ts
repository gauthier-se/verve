import { vi } from "vitest";

/** The media query of a dark system preference. */
const darkQuery = "(prefers-color-scheme: dark)";

/** A color scheme of the system. */
export type ColorScheme = "light" | "dark";

/**
 * Makes `matchMedia`, which jsdom lacks, report `scheme` as the color scheme
 * of the system, until the test unstubs its globals. `change` switches it and
 * notifies the listeners of the media query, as a browser does when the
 * system preference changes while the app is open. Other media queries never
 * match.
 */
export function stubColorScheme(scheme: ColorScheme) {
  let dark = scheme === "dark";
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  vi.stubGlobal("matchMedia", (media: string): MediaQueryList => {
    const list = {
      media,
      get matches() {
        return media === darkQuery && dark;
      },
      onchange: null,
      addEventListener: (
        _type: string,
        listener: (event: MediaQueryListEvent) => void,
      ) => {
        if (media === darkQuery) {
          listeners.add(listener);
        }
      },
      removeEventListener: (
        _type: string,
        listener: (event: MediaQueryListEvent) => void,
      ) => {
        listeners.delete(listener);
      },
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    };
    return list as MediaQueryList;
  });

  return {
    /** Switches the color scheme of the system to `next`. */
    change(next: ColorScheme) {
      dark = next === "dark";
      for (const listener of listeners) {
        listener({ matches: dark, media: darkQuery } as MediaQueryListEvent);
      }
    },
  };
}
