import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CurrentUser } from "@/api/generated";
import { getCurrentUserQueryKey } from "@/api/generated/@tanstack/react-query.gen";
import { startInLanguage } from "@/test/language";
import { fakePreferences, noPreferences } from "@/test/preferences";
import { renderRoute } from "@/test/render";
import { fakeAuth, member, server, unauthorized } from "@/test/server";
import { denyStorage } from "@/test/storage";
import { preferencesPath, stubBrowserTimezone } from "@/test/timezone";

/** Where the web app keeps the mismatch of the zone of the browser. */
const mismatchKey = "verve.timezoneMismatch";

/** The moment the tests start. */
const now = new Date("2026-12-01T09:00:00Z");

/** One hour, in milliseconds. */
const hour = 60 * 60 * 1000;

/** The time `ms` after `now`. */
function after(ms: number): Date {
  return new Date(now.getTime() + ms);
}

/** The text of the banner for `member`, in Paris, with a browser in New York. */
const bannerText =
  "Your browser is in America/New_York, but your days still follow Europe/Paris.";

/** Keeps a mismatch with a browser in New York since `since`. */
function storeMismatch(since: Date, kept = false) {
  localStorage.setItem(
    mismatchKey,
    JSON.stringify({
      zone: "America/New_York",
      since: since.toISOString(),
      kept,
    }),
  );
}

/** The mismatch that the app keeps, or null without one. */
function storedMismatch(): unknown {
  const raw = localStorage.getItem(mismatchKey);
  return raw === null ? null : JSON.parse(raw);
}

/** Opens the shell for `user`, with `timeZone` as the zone of the browser. */
async function openShell(
  timeZone = "America/New_York",
  user: CurrentUser = member,
) {
  stubBrowserTimezone(timeZone);
  server.use(...fakeAuth({ user, signedIn: true }));
  const rendered = renderRoute("/");
  await screen.findByRole("heading", { level: 1, name: "Verve" });
  return rendered;
}

/** The banner, once it shows. */
function findBanner() {
  return screen.findByRole("region", { name: "Timezone change" });
}

/** The banner, or null while it does not show. */
function queryBanner() {
  return screen.queryByRole("region", { name: "Timezone change" });
}

/** Hides the page, as when the user leaves its tab, then shows it again. */
function returnToPage() {
  const visibility = vi.spyOn(document, "visibilityState", "get");
  visibility.mockReturnValue("hidden");
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  visibility.mockReturnValue("visible");
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

beforeEach(() => {
  // Only the clock is fake: the requests and the queries of Testing Library
  // run on real timers.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("TimezoneBanner", () => {
  it("given a user in Europe/Paris and a browser in America/New_York, when the app loads, then it keeps the zone of the browser and since when it differs, and shows no banner", async () => {
    await openShell("America/New_York");

    await waitFor(() => {
      expect(storedMismatch()).toEqual({
        zone: "America/New_York",
        since: "2026-12-01T09:00:00.000Z",
        kept: false,
      });
    });
    expect(queryBanner()).not.toBeInTheDocument();
  });

  it("given a mismatch with the same zone of the browser for 24 hours, when the app loads, then the shell shows a banner that offers to switch or to keep the preference", async () => {
    storeMismatch(after(-24 * hour));
    await openShell("America/New_York");

    const banner = await findBanner();

    expect(banner).toHaveTextContent(bannerText);
    expect(
      within(banner).getByRole("button", {
        name: "Switch to America/New_York",
      }),
    ).toBeEnabled();
    expect(
      within(banner).getByRole("button", { name: "Keep Europe/Paris" }),
    ).toBeEnabled();
  });

  it("given a mismatch that began while the app was open, when the page becomes visible again 24 hours later, then the banner shows and a live region that was already on the page announces its message alone", async () => {
    await openShell("America/New_York");
    await waitFor(() => {
      expect(storedMismatch()).not.toBeNull();
    });
    const liveRegions = [...document.querySelectorAll('[aria-live="polite"]')];

    vi.setSystemTime(after(24 * hour));
    returnToPage();

    const banner = await findBanner();
    expect(
      liveRegions.filter((region) => region.textContent === bannerText),
    ).toHaveLength(1);
    // Its buttons and its errors are not announced a second time.
    expect(banner.closest("[aria-live]")).toBeNull();
  });

  it("given the banner, when the user switches, then the zone of the browser is saved as their timezone, the banner goes away and the entry is removed", async () => {
    const user = userEvent.setup();
    const bodies = fakePreferences(noPreferences);
    storeMismatch(after(-30 * hour));
    const { queryClient } = await openShell("America/New_York");
    const banner = await findBanner();

    await user.click(
      within(banner).getByRole("button", {
        name: "Switch to America/New_York",
      }),
    );

    await waitFor(() => {
      expect(queryBanner()).not.toBeInTheDocument();
    });
    expect(bodies).toEqual([{ timezone: "America/New_York" }]);
    expect(storedMismatch()).toBeNull();
    expect(queryClient.getQueryData(getCurrentUserQueryKey())).toEqual({
      ...member,
      timezone: "America/New_York",
    });
  });

  it("given the banner, when the switch fails, then the banner says so and stays", async () => {
    const user = userEvent.setup();
    server.use(http.patch(preferencesPath, () => HttpResponse.error()));
    storeMismatch(after(-30 * hour));
    await openShell("America/New_York");
    const banner = await findBanner();

    await user.click(
      within(banner).getByRole("button", {
        name: "Switch to America/New_York",
      }),
    );

    expect(await within(banner).findByRole("alert")).toHaveTextContent(
      "Something went wrong. Try again.",
    );
    expect(queryBanner()).toBeInTheDocument();
    expect(storedMismatch()).not.toBeNull();
  });

  it("given the banner, when the user keeps their preference, then the banner goes away and stays away at the next load while the zone of the browser stays", async () => {
    const user = userEvent.setup();
    const bodies = fakePreferences(noPreferences);
    storeMismatch(after(-30 * hour));
    const { unmount } = await openShell("America/New_York");
    const banner = await findBanner();

    await user.click(
      within(banner).getByRole("button", { name: "Keep Europe/Paris" }),
    );

    await waitFor(() => {
      expect(queryBanner()).not.toBeInTheDocument();
    });
    expect(storedMismatch()).toEqual({
      zone: "America/New_York",
      since: after(-30 * hour).toISOString(),
      kept: true,
    });

    unmount();
    vi.setSystemTime(after(48 * hour));
    await openShell("America/New_York");
    await waitFor(() => {
      expect(storedMismatch()).toMatchObject({ kept: true });
    });

    expect(queryBanner()).not.toBeInTheDocument();
    expect(bodies).toEqual([]);
  });

  it("given a kept preference, when the zone of the browser changes again and 24 hours pass, then the banner offers the new zone", async () => {
    storeMismatch(after(-48 * hour), true);
    await openShell("America/Chicago");
    await waitFor(() => {
      expect(storedMismatch()).toMatchObject({
        zone: "America/Chicago",
        kept: false,
      });
    });
    expect(queryBanner()).not.toBeInTheDocument();

    vi.setSystemTime(after(24 * hour));
    returnToPage();

    const banner = await findBanner();
    expect(
      within(banner).getByRole("button", { name: "Switch to America/Chicago" }),
    ).toBeInTheDocument();
  });

  it("given a mismatch, when the app loads with a zone of the browser that matches the preference again, then the entry is removed", async () => {
    storeMismatch(after(-30 * hour));
    await openShell("Europe/Paris");

    await waitFor(() => {
      expect(storedMismatch()).toBeNull();
    });
    expect(queryBanner()).not.toBeInTheDocument();
  });

  it("given a mismatch, when the user signs out, then the entry is removed", async () => {
    const user = userEvent.setup();
    await openShell("America/New_York");
    await waitFor(() => {
      expect(storedMismatch()).not.toBeNull();
    });

    const sidebar = await screen.findByRole("navigation", { name: "Main" });
    await user.click(within(sidebar).getByRole("button", { name: "Sign out" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Log in" }),
    ).toBeInTheDocument();
    expect(storedMismatch()).toBeNull();
  });

  it("given a mismatch, when the session expires and a query of the page answers 401, then the entry is removed", async () => {
    const { queryClient } = await openShell("America/New_York");
    await waitFor(() => {
      expect(storedMismatch()).not.toBeNull();
    });
    server.use(...fakeAuth({ user: member }), unauthorized("/api/v1/imports"));

    await act(() => queryClient.invalidateQueries());

    expect(
      await screen.findByRole("heading", { level: 1, name: "Log in" }),
    ).toBeInTheDocument();
    expect(storedMismatch()).toBeNull();
  });

  it("given local storage that throws, as in some private windows, when the page becomes visible again days later, then no banner shows and the page stays usable", async () => {
    denyStorage();
    await openShell("America/New_York");

    vi.setSystemTime(after(10 * 24 * hour));
    returnToPage();

    expect(
      screen.getByRole("heading", { level: 1, name: "Verve" }),
    ).toBeInTheDocument();
    expect(queryBanner()).not.toBeInTheDocument();
  });

  it("given a user without a timezone and an old mismatch, when the app loads, then they get the first-login dialog and no banner", async () => {
    storeMismatch(after(-48 * hour));
    stubBrowserTimezone("America/New_York");
    server.use(
      ...fakeAuth({ user: { ...member, timezone: null }, signedIn: true }),
    );
    renderRoute("/");

    expect(
      await screen.findByRole("dialog", { name: "Confirm your timezone" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(storedMismatch()).toBeNull();
    });
    expect(queryBanner()).not.toBeInTheDocument();
  });

  it("given the banner and no action of the user, when the page becomes visible again days later, then the preference never changes", async () => {
    const bodies = fakePreferences(noPreferences);
    storeMismatch(after(-30 * hour));
    await openShell("America/New_York");
    await findBanner();

    vi.setSystemTime(after(10 * 24 * hour));
    returnToPage();

    expect(await findBanner()).toHaveTextContent(bannerText);
    expect(bodies).toEqual([]);
  });

  it("given the banner, then its buttons are reachable with the keyboard and Enter keeps the preference", async () => {
    const user = userEvent.setup();
    storeMismatch(after(-30 * hour));
    await openShell("America/New_York");
    const banner = await findBanner();
    const switchButton = within(banner).getByRole("button", {
      name: "Switch to America/New_York",
    });
    const keepButton = within(banner).getByRole("button", {
      name: "Keep Europe/Paris",
    });

    for (let presses = 0; presses < 50; presses++) {
      if (document.activeElement === switchButton) {
        break;
      }
      await user.tab();
    }
    expect(switchButton).toHaveFocus();
    await user.tab();
    expect(keepButton).toHaveFocus();
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(queryBanner()).not.toBeInTheDocument();
    });
    expect(storedMismatch()).toMatchObject({ kept: true });
  });

  it("given the app in French, then every text of the banner is translated", async () => {
    await startInLanguage("fr");
    storeMismatch(after(-30 * hour));
    await openShell("America/New_York");

    const banner = await screen.findByRole("region", {
      name: "Changement de fuseau horaire",
    });
    expect(banner).toHaveTextContent(
      "Votre navigateur est dans le fuseau America/New_York, mais vos journées suivent toujours Europe/Paris.",
    );
    expect(
      within(banner).getByRole("button", { name: "Passer à America/New_York" }),
    ).toBeInTheDocument();
    expect(
      within(banner).getByRole("button", { name: "Garder Europe/Paris" }),
    ).toBeInTheDocument();
  });
});
