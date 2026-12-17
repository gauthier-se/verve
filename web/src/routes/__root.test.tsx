import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { getPreferencesQueryKey } from "@/api/generated/@tanstack/react-query.gen";
import { stubColorScheme } from "@/test/color-scheme";
import { answerDefaultLanguage, stubBrowserLanguages } from "@/test/language";
import { stubLocationAssign } from "@/test/location";
import { answerPreferences, noPreferences } from "@/test/preferences";
import { renderRoute, renderWithSession } from "@/test/render";
import { fakeAuth, member, meta, server } from "@/test/server";
import { preferencesPath } from "@/test/timezone";
import { lastThemeKey } from "@/theme/theme";

/** Renders the not-found page, whose link to the home page navigates client-side. */
async function renderLoadedApp() {
  const result = renderRoute("/does-not-exist");
  const footer = await screen.findByRole("contentinfo");
  expect(await within(footer).findByText("Verve 1.0.0")).toBeInTheDocument();
  return { ...result, footer };
}

function upgradeServer() {
  server.use(
    http.get("/api/v1/meta", () =>
      HttpResponse.json({ ...meta, version: "1.1.0" }),
    ),
  );
}

describe("root route", () => {
  it("given the server was upgraded, when the window regains focus, then the next client-side navigation performs a full page load of the target URL", async () => {
    const user = userEvent.setup();
    const assign = stubLocationAssign();
    const { footer } = await renderLoadedApp();
    upgradeServer();

    act(() => {
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    });
    expect(await within(footer).findByText("Verve 1.1.0")).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
    await user.click(screen.getByRole("link", { name: "Back to home" }));

    expect(assign).toHaveBeenCalledExactlyOnceWith("/");
  });

  it("given the server was upgraded, when 5 minutes pass, then the next client-side navigation performs a full page load of the target URL", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const assign = stubLocationAssign();
    const { footer } = await renderLoadedApp();
    upgradeServer();

    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(within(footer).getByText("Verve 1.0.0")).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await within(footer).findByText("Verve 1.1.0")).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Back to home" }));

    expect(assign).toHaveBeenCalledExactlyOnceWith("/");
  });

  it("given the server version did not change, when the user navigates, then the navigation stays client-side", async () => {
    const user = userEvent.setup();
    const assign = stubLocationAssign();
    server.use(...fakeAuth({ user: member, signedIn: true }));
    const { router } = await renderLoadedApp();

    await user.click(screen.getByRole("link", { name: "Back to home" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Verve" }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("language", () => {
  /** The sign out button of the sidebar, in French. */
  function findFrenchSignOut() {
    return screen.findByRole("button", { name: "Se déconnecter" });
  }

  it("given a signed-in user with the language preference fr and an English browser, then the app shows French and <html lang> is fr", async () => {
    stubBrowserLanguages(["en-US", "en"]);
    answerPreferences({ ...noPreferences, language: "fr" });
    renderWithSession("/");

    expect(await findFrenchSignOut()).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("fr");
  });

  it("given the app in the language of the preference, when the preference changes and the app reads it again, then the app shows the new language at once, without a reload", async () => {
    const assign = stubLocationAssign();
    answerPreferences({ ...noPreferences, language: "fr" });
    renderWithSession("/");
    await findFrenchSignOut();

    answerPreferences({ ...noPreferences, language: "en" });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    });

    expect(
      await screen.findByRole("button", { name: "Sign out" }),
    ).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("en");
    expect(assign).not.toHaveBeenCalled();
  });

  it("given a signed-in user without a language preference and a French browser, then the app shows French", async () => {
    stubBrowserLanguages(["fr-FR", "fr"]);
    renderWithSession("/");

    expect(await findFrenchSignOut()).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("fr");
  });

  it("given a signed-in user without a language preference, a German browser and an instance in French, then the app shows the default language of the instance", async () => {
    stubBrowserLanguages(["de-DE", "de"]);
    answerDefaultLanguage("fr");
    renderWithSession("/");

    expect(await findFrenchSignOut()).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("fr");
  });

  it.each([
    {
      given: "a French browser and an instance in English",
      browserLanguages: ["fr-FR"],
      defaultLanguage: "en",
      lang: "fr",
      title: "Connexion",
    },
    {
      given: "a German browser and an instance in French",
      browserLanguages: ["de-DE"],
      defaultLanguage: "fr",
      lang: "fr",
      title: "Connexion",
    },
    {
      given:
        "a German browser and an instance in a language that Verve does not know",
      browserLanguages: ["de-DE"],
      defaultLanguage: "it",
      lang: "en",
      title: "Log in",
    },
  ])(
    "given $given, when the login page opens, then it shows $lang",
    async ({ browserLanguages, defaultLanguage, lang, title }) => {
      stubBrowserLanguages(browserLanguages);
      answerDefaultLanguage(defaultLanguage);
      server.use(...fakeAuth({ user: member }));
      renderRoute("/login");

      expect(
        await screen.findByRole("heading", { level: 1, name: title }),
      ).toBeInTheDocument();
      expect(document.documentElement.lang).toBe(lang);
    },
  );

  it('given localStorage["verve.language"] = "en" and a French browser, when the app loads, then it is no longer read: the app shows French', async () => {
    localStorage.setItem("verve.language", "en");
    stubBrowserLanguages(["fr-FR", "fr"]);
    renderWithSession("/");

    expect(await findFrenchSignOut()).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("fr");
  });

  it("given a French browser and an instance in English, when the app detects the language, then it writes nothing to localStorage", async () => {
    stubBrowserLanguages(["fr-FR", "fr"]);
    server.use(...fakeAuth({ user: member }));
    renderRoute("/login");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    expect(localStorage.length).toBe(0);
  });

  it("given a signed-in user with the language preference fr and an English browser, when they sign out, then the login page shows English", async () => {
    const user = userEvent.setup();
    stubBrowserLanguages(["en-US", "en"]);
    answerPreferences({ ...noPreferences, language: "fr" });
    renderWithSession("/");

    await user.click(await findFrenchSignOut());

    expect(
      await screen.findByRole("heading", { level: 1, name: "Log in" }),
    ).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("en");
  });
});

describe("theme", () => {
  /** Whether `<html>` shows the dark theme. */
  function isDark() {
    return document.documentElement.classList.contains("dark");
  }

  it("given a signed-in user with the theme dark and a light system, then the app is dark", async () => {
    stubColorScheme("light");
    answerPreferences({ ...noPreferences, theme: "dark" });
    renderWithSession("/");
    await screen.findByRole("button", { name: "Sign out" });

    await waitFor(() => {
      expect(isDark()).toBe(true);
    });
  });

  it("given a signed-in user with the theme light and a dark system, then the app is light", async () => {
    stubColorScheme("dark");
    answerPreferences({ ...noPreferences, theme: "light" });
    renderWithSession("/");
    await screen.findByRole("button", { name: "Sign out" });

    await waitFor(() => {
      expect(isDark()).toBe(false);
    });
  });

  it("given a signed-in user without a theme and a dark system, when the system turns light while the app is open, then the app follows it", async () => {
    const system = stubColorScheme("dark");
    renderWithSession("/");
    await screen.findByRole("button", { name: "Sign out" });
    await waitFor(() => {
      expect(isDark()).toBe(true);
    });

    act(() => {
      system.change("light");
    });

    expect(isDark()).toBe(false);
  });

  it("given a dark system, when the login page opens, then it is dark", async () => {
    stubColorScheme("dark");
    server.use(...fakeAuth({ user: member }));
    renderRoute("/login");

    await screen.findByRole("heading", { level: 1, name: "Log in" });
    expect(isDark()).toBe(true);
  });

  it("given a signed-in user with the theme dark and a light system, when they sign out, then the login page is light", async () => {
    const user = userEvent.setup();
    stubColorScheme("light");
    answerPreferences({ ...noPreferences, theme: "dark" });
    renderWithSession("/");
    await waitFor(() => {
      expect(isDark()).toBe(true);
    });

    await user.click(screen.getByRole("button", { name: "Sign out" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Log in" }),
    ).toBeInTheDocument();
    expect(isDark()).toBe(false);
    expect(localStorage.getItem(lastThemeKey)).toBeNull();
  });

  it("given a reload of a page of a session whose last theme is dark, on a light system, then <html> stays dark while the session and its preferences load", async () => {
    stubColorScheme("light");
    // What the theme script of index.html shows before the bundle.
    localStorage.setItem(lastThemeKey, "dark");
    document.documentElement.classList.add("dark");
    // The class of <html> before each of its changes.
    const classes: (string | null)[] = [];
    const observer = new MutationObserver((records) => {
      classes.push(...records.map((record) => record.oldValue));
    });
    observer.observe(document.documentElement, {
      attributeFilter: ["class"],
      attributeOldValue: true,
    });
    onTestFinished(() => {
      observer.disconnect();
    });
    server.use(
      http.get(preferencesPath, async () => {
        await delay(50);
        return HttpResponse.json({ ...noPreferences, theme: "dark" });
      }),
    );
    const { queryClient } = renderWithSession("/");

    await waitFor(() => {
      expect(queryClient.getQueryState(getPreferencesQueryKey())?.status).toBe(
        "success",
      );
    });

    classes.push(...observer.takeRecords().map((record) => record.oldValue));
    expect(classes.filter((value) => !value?.includes("dark"))).toEqual([]);
    expect(isDark()).toBe(true);
  });
});
