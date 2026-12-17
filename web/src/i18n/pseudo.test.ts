import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it, onTestFinished } from "vitest";

import { initI18n } from "@/i18n";
import { pseudoLocalize } from "@/i18n/pseudo";
import { answerDefaultLanguage, stubBrowserLanguages } from "@/test/language";
import { answerPreferences, noPreferences } from "@/test/preferences";
import { renderRoute, renderWithSession } from "@/test/render";
import { fakeAuth, member, server } from "@/test/server";

/** Opens the app with ?lng=pseudo until the end of the test. */
function openWithPseudoLocale() {
  window.history.replaceState(null, "", "/?lng=pseudo");
  onTestFinished(() => {
    window.history.replaceState(null, "", "/");
  });
}

describe("pseudoLocalize", () => {
  it("given a string, when it is pseudo-localized, then every letter is accented, it is about 40 percent longer and wrapped in brackets", () => {
    expect(pseudoLocalize("Verve")).toBe("[Ṽéŕṽé~~]");
  });

  it("given a longer sentence, when it is pseudo-localized, then the content is about 40 percent longer and contains no plain ASCII letters", () => {
    const source = "Your health data, on your server.";

    const result = pseudoLocalize(source);

    expect(result.startsWith("[")).toBe(true);
    expect(result.endsWith("]")).toBe(true);
    const content = result.slice(1, -1);
    expect(content.length).toBe(Math.round(source.length * 1.4));
    expect(content).not.toMatch(/[A-Za-z]/);
  });
});

describe("pseudo-locale in development", () => {
  it("given a development build opened with ?lng=pseudo, when a text is translated, then it is pseudo-localized", async () => {
    openWithPseudoLocale();

    const i18n = await initI18n();

    expect(i18n.t("home.tagline")).toBe(
      pseudoLocalize("Your health data, on your server."),
    );
  });
});

describe("pseudo-locale in the app", () => {
  it("given ?lng=pseudo, a French browser and an instance in French, when the login page opens, then it stays pseudo-localized from English", async () => {
    openWithPseudoLocale();
    stubBrowserLanguages(["fr-FR", "fr"]);
    answerDefaultLanguage("fr");
    await initI18n();
    server.use(...fakeAuth({ user: member }));
    renderRoute("/login");

    // The footer shows the version once the metadata, which holds the
    // default language of the instance, has loaded.
    expect(await screen.findByText("Verve 1.0.0")).toBeInTheDocument();

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: pseudoLocalize("Log in"),
      }),
    ).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("en");
  });

  it("given ?lng=pseudo and a signed-in user with the language preference fr, when the app opens, then it stays pseudo-localized from English", async () => {
    openWithPseudoLocale();
    answerPreferences({ ...noPreferences, language: "fr", theme: "dark" });
    await initI18n();
    renderWithSession("/");

    // The theme of the preferences shows once they have loaded.
    await waitFor(() => {
      expect(document.documentElement).toHaveClass("dark");
    });

    expect(
      screen.getByRole("button", { name: pseudoLocalize("Sign out") }),
    ).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("en");
  });
});
