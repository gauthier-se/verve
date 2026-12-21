import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CurrentUser, Preferences } from "@/api/generated";
import {
  getCurrentUserQueryKey,
  getPreferencesQueryKey,
} from "@/api/generated/@tanstack/react-query.gen";
import { startInLanguage, stubBrowserLanguages } from "@/test/language";
import { fakePreferences, noPreferences } from "@/test/preferences";
import { problemResponse } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { fakeAuth, member, server } from "@/test/server";
import { preferencesPath, stubBrowserTimezone } from "@/test/timezone";
import { dashboardToken, fakeTokens } from "@/test/tokens";

/** A member who has not confirmed a timezone yet. */
const newcomer: CurrentUser = { ...member, timezone: null };

/** The preferences of `newcomer`, who chose none, not even a week start. */
const newcomerPreferences: Preferences = { ...noPreferences, timezone: null };

/** Opens the shell for `newcomer`, with `timeZone` as the browser zone. */
async function openShell(timeZone = "Asia/Tokyo") {
  stubBrowserTimezone(timeZone);
  server.use(...fakeAuth({ user: newcomer, signedIn: true }));
  const rendered = renderRoute("/");
  const dialog = await screen.findByRole("dialog", {
    name: "Confirm your timezone",
  });
  return { ...rendered, dialog };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("TimezoneDialog", () => {
  it("given a user without a timezone, when the shell opens, then a dialog proposes the timezone of the browser in an editable field", async () => {
    const { dialog } = await openShell("Asia/Tokyo");

    const field = within(dialog).getByRole("textbox", { name: "Timezone" });
    expect(field).toHaveValue("Asia/Tokyo");
    expect(field).toBeEnabled();
  });

  it("given the dialog, when the user confirms the proposed timezone, then it is stored, the dialog closes and the user of the session has it", async () => {
    const user = userEvent.setup();
    const bodies = fakePreferences(newcomerPreferences);
    const { dialog, queryClient } = await openShell("Asia/Tokyo");

    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    // The browser of jsdom is in en-US, whose week starts on Sunday.
    expect(bodies).toEqual([{ timezone: "Asia/Tokyo", weekStart: "sunday" }]);
    expect(queryClient.getQueryData(getCurrentUserQueryKey())).toEqual({
      ...newcomer,
      timezone: "Asia/Tokyo",
    });
  });

  it.each([
    { locale: "en-US", weekStart: "sunday" },
    { locale: "en-GB", weekStart: "monday" },
  ] as const)(
    "given a user without a week start and a browser in $locale, when they confirm the timezone, then the week start of the browser is stored with it and the app has it",
    async ({ locale, weekStart }) => {
      const user = userEvent.setup();
      stubBrowserLanguages([locale]);
      const bodies = fakePreferences(newcomerPreferences);
      const { dialog, queryClient } = await openShell("Asia/Tokyo");

      await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
      expect(bodies).toEqual([{ timezone: "Asia/Tokyo", weekStart }]);
      expect(queryClient.getQueryData(getPreferencesQueryKey())).toEqual({
        ...newcomerPreferences,
        timezone: "Asia/Tokyo",
        weekStart,
      });
    },
  );

  it("given a user who has a week start, when they confirm the timezone, then they keep their week start", async () => {
    const user = userEvent.setup();
    stubBrowserLanguages(["en-US"]);
    const bodies = fakePreferences({
      ...newcomerPreferences,
      weekStart: "monday",
    });
    const { dialog } = await openShell("Asia/Tokyo");

    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(bodies).toEqual([{ timezone: "Asia/Tokyo" }]);
  });

  it("given a user whose week start another device stored once the page loaded their preferences, when they confirm the timezone, then they keep that week start", async () => {
    const user = userEvent.setup();
    stubBrowserLanguages(["en-US"]);
    const bodies = fakePreferences(newcomerPreferences);
    const { dialog, queryClient } = await openShell("Asia/Tokyo");
    await waitFor(() => {
      expect(queryClient.getQueryData(getPreferencesQueryKey())).toBeDefined();
    });
    server.use(
      http.get(preferencesPath, () =>
        HttpResponse.json({ ...newcomerPreferences, weekStart: "monday" }),
      ),
    );

    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(bodies).toEqual([{ timezone: "Asia/Tokyo" }]);
  });

  it("given a page with dates, when the user confirms a timezone, then the page shows its dates in it at once", async () => {
    const user = userEvent.setup();
    fakePreferences(newcomerPreferences);
    // October 2 in Tokyo. Until the user confirms a zone, the page shows it in
    // the zone of the machine, October 1 from UTC-12 to UTC+8.
    fakeTokens([{ ...dashboardToken, createdAt: "2026-10-01T15:30:00Z" }]);
    stubBrowserTimezone("Asia/Tokyo");
    server.use(...fakeAuth({ user: newcomer, signedIn: true }));
    renderRoute("/settings/tokens");
    const dialog = await screen.findByRole("dialog", {
      name: "Confirm your timezone",
    });

    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    const table = await screen.findByRole("table", { name: "API tokens" });
    const [, row] = within(table).getAllByRole("row");
    await waitFor(() => {
      expect(row && within(row).getAllByRole("cell")[3]).toHaveTextContent(
        "Oct 2, 2026",
      );
    });
  });

  it("given the dialog, when the user replaces the timezone with the keyboard and presses Enter, then the edited one is stored", async () => {
    const user = userEvent.setup();
    const bodies = fakePreferences(newcomerPreferences);
    const { dialog } = await openShell("Asia/Tokyo");
    const field = within(dialog).getByRole("textbox", { name: "Timezone" });

    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    await user.clear(field);
    await user.keyboard("Europe/Paris{Enter}");

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(bodies).toEqual([{ timezone: "Europe/Paris", weekStart: "sunday" }]);
  });

  it("given the dialog, then focus starts in the field and Tab moves through its buttons without leaving it", async () => {
    const user = userEvent.setup();
    const { dialog } = await openShell();
    const field = within(dialog).getByRole("textbox", { name: "Timezone" });

    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    await user.tab();
    expect(
      within(dialog).getByRole("button", { name: "Not now" }),
    ).toHaveFocus();
    await user.tab();
    expect(
      within(dialog).getByRole("button", { name: "Confirm" }),
    ).toHaveFocus();
    await user.tab();
    expect(field).toHaveFocus();
  });

  it.each([
    {
      name: "presses Escape",
      dismiss: (user: UserEvent) => user.keyboard("{Escape}"),
    },
    {
      name: "chooses Not now",
      dismiss: (user: UserEvent) =>
        user.click(screen.getByRole("button", { name: "Not now" })),
    },
  ])(
    "given the dialog, when the user $name, then it closes without storing a timezone and the page is usable",
    async ({ dismiss }) => {
      const user = userEvent.setup();
      const bodies = fakePreferences(newcomerPreferences);
      await openShell();

      await dismiss(user);

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
      expect(
        screen.getByRole("heading", { level: 1, name: "Verve" }),
      ).toBeInTheDocument();
      expect(bodies).toEqual([]);
    },
  );

  it("given a name that is not a timezone, when the user confirms it, then the dialog says so and stays open", async () => {
    const user = userEvent.setup();
    server.use(
      http.patch(preferencesPath, () =>
        problemResponse({
          title: "Unprocessable Entity",
          status: 422,
          code: "timezone_invalid",
        }),
      ),
    );
    const { dialog } = await openShell("Mars/Olympus_Mons");

    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Verve does not know this timezone. Enter a name such as Europe/Paris.",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("given an empty field, when the user confirms, then the field says that it is required and nothing is sent", async () => {
    const user = userEvent.setup();
    const bodies = fakePreferences(newcomerPreferences);
    const { dialog } = await openShell();
    const field = within(dialog).getByRole("textbox", { name: "Timezone" });

    await user.clear(field);
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription("Enter a timezone.");
    expect(bodies).toEqual([]);
  });

  it("given a user with a timezone, when the shell opens, then no dialog asks for it", async () => {
    server.use(...fakeAuth({ user: member, signedIn: true }));
    renderRoute("/");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Verve" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("given the app in French, then the dialog is translated", async () => {
    await startInLanguage("fr");
    stubBrowserTimezone("Europe/Paris");
    server.use(...fakeAuth({ user: newcomer, signedIn: true }));
    renderRoute("/");

    const dialog = await screen.findByRole("dialog", {
      name: "Confirmez votre fuseau horaire",
    });
    expect(dialog).toHaveAccessibleDescription(
      "Vos journées commencent à minuit dans ce fuseau horaire. Il vient de votre navigateur : corrigez-le s'il est faux.",
    );
    expect(
      within(dialog).getByRole("textbox", { name: "Fuseau horaire" }),
    ).toHaveValue("Europe/Paris");
    expect(
      within(dialog).getByRole("button", { name: "Confirmer" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Plus tard" }),
    ).toBeInTheDocument();
  });
});
