import { describe, expect, it } from "vitest";

import styles from "@/styles.css?inline";

/** The bodies of the top-level rules of `css` whose selector is `selector`. */
function ruleBodies(css: string, selector: string) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return Array.from(
    css.matchAll(new RegExp(`^${escaped} \\{([^}]*)\\}`, "gm")),
    (match) => match[1] ?? "",
  ).join("\n");
}

describe("stylesheet", () => {
  it("given the class dark on <html>, then the dark theme colors apply, and the light ones otherwise", () => {
    const dark = ruleBodies(styles, ".dark");
    const light = ruleBodies(styles, ":root");

    expect(dark).toMatch(/--background:\s*oklch\(0\.145 0 0\)/);
    expect(dark).toMatch(/--foreground:\s*oklch\(0\.985 0 0\)/);
    expect(light).toMatch(/--background:\s*oklch\(1 0 0\)/);
  });

  it("given the class dark on <html>, then the Tailwind dark variant applies through the class", () => {
    expect(styles).toMatch(/\.dark\\:/);
    expect(styles).toContain(":where(.dark, .dark *)");
  });

  it("given the system prefers a dark color scheme, then the stylesheet changes nothing by itself: the class of <html> decides", () => {
    expect(styles).not.toContain("prefers-color-scheme");
  });
});
