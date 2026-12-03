import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { http } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CurrentUser } from "@/api/generated";
import { acceptPasswordChange, passwordPath, rejection } from "@/test/account";
import { renderRoute } from "@/test/render";
import { admin, fakeAuth, member, server } from "@/test/server";
import {
  acceptPreferences,
  preferencesPath,
  stubBrowserTimezone,
} from "@/test/timezone";
import { dashboardToken, fakeTokens } from "@/test/tokens";

/** Opens the account page for `account`, once it shows its heading. */
async function openAccountPage(account: CurrentUser = member) {
  server.use(...fakeAuth({ user: account, signedIn: true }));
  const rendered = renderRoute("/settings/account");
  await screen.findByRole("heading", { level: 1, name: "Account" });
  return rendered;
}

/** The terms of the details of the account, each with its value. */
function accountDetails() {
  const terms = screen.getAllByRole("term").map((term) => term.textContent);
  const values = screen
    .getAllByRole("definition")
    .map((value) => value.textContent);
  return terms.map((term, i) => [term, values[i]]);
}

interface PasswordChange {
  current: string;
  password: string;
  confirmation: string;
}

/** Fills in the password form and submits it, then returns the form. */
async function changePassword(
  user: UserEvent,
  { current, password, confirmation }: PasswordChange,
) {
  const form = screen.getByRole("form", { name: "Password" });
  await user.type(within(form).getByLabelText("Current password"), current);
  await user.type(within(form).getByLabelText("New password"), password);
  await user.type(
    within(form).getByLabelText("Confirm new password"),
    confirmation,
  );
  await user.click(
    within(form).getByRole("button", { name: "Change password" }),
  );
  return form;
}

/** Replaces the timezone of the timezone form with `timezone` and saves it. */
async function saveTimezone(user: UserEvent, timezone: string) {
  const form = screen.getByRole("form", { name: "Timezone" });
  const field = within(form).getByRole("textbox", { name: "Timezone" });
  await user.clear(field);
  await user.type(field, timezone);
  await user.click(within(form).getByRole("button", { name: "Save" }));
  return form;
}

/** A change whose two new passwords match. */
const validChange: PasswordChange = {
  current: "correct horse battery staple",
  password: "a new and longer passphrase",
  confirmation: "a new and longer passphrase",
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("account page", () => {
  describe("details", () => {
    it.each([
      {
        name: "a member with an email",
        account: member,
        details: [
          ["Username", "alice"],
          ["Email", "alice@example.com"],
          ["Role", "Member"],
        ],
      },
      {
        name: "an admin without an email",
        account: admin,
        details: [
          ["Username", "admin"],
          ["Role", "Admin"],
        ],
      },
    ])(
      "given the account page of $name, then it shows the username, the email when there is one, and the translated role",
      async ({ account, details }) => {
        await openAccountPage(account);

        expect(accountDetails()).toEqual(details);
      },
    );
  });

  describe("password", () => {
    it("given the password form, when the two new passwords differ, then it says so and sends nothing", async () => {
      const user = userEvent.setup();
      const bodies = acceptPasswordChange();
      await openAccountPage();

      const form = await changePassword(user, {
        ...validChange,
        confirmation: "a different passphrase",
      });

      const confirmation = within(form).getByLabelText("Confirm new password");
      expect(confirmation).toHaveAttribute("aria-invalid", "true");
      expect(confirmation).toHaveAccessibleDescription(
        "The passwords do not match.",
      );
      expect(bodies).toEqual([]);
    });

    it("given empty fields, when the form is submitted, then each field says that it is required and nothing is sent", async () => {
      const user = userEvent.setup();
      const bodies = acceptPasswordChange();
      await openAccountPage();
      const form = screen.getByRole("form", { name: "Password" });

      await user.click(
        within(form).getByRole("button", { name: "Change password" }),
      );

      expect(
        within(form).getByLabelText("Current password"),
      ).toHaveAccessibleDescription("Enter your current password.");
      expect(
        within(form).getByLabelText("New password"),
      ).toHaveAccessibleDescription("Enter a new password.");
      expect(bodies).toEqual([]);
    });

    it.each([
      {
        status: 403,
        code: "invalid_credentials",
        message: "The username, email or password is incorrect.",
      },
      {
        status: 422,
        code: "password_too_short",
        message: "Use at least 12 characters for the password.",
      },
      {
        status: 422,
        code: "password_too_long",
        message: "Use at most 128 characters for the password.",
      },
      {
        status: 422,
        code: "password_too_common",
        message: "This password is too common. Choose another one.",
      },
      {
        status: 429,
        code: "rate_limited",
        retryAfter: 90,
        message: "Too many attempts. Try again in 1m 30s.",
      },
    ])(
      "given the password form, when the API answers $code, then the form shows its translated message",
      async ({ message, ...problem }) => {
        const user = userEvent.setup();
        server.use(http.post(passwordPath, () => rejection(problem)));
        await openAccountPage();

        const form = await changePassword(user, validChange);

        expect(await within(form).findByRole("alert")).toHaveTextContent(
          message,
        );
        expect(within(form).getByLabelText("Current password")).toHaveValue(
          validChange.current,
        );
      },
    );

    it("given the password form, when the change succeeds, then the form empties and says that the password changed and that the other sessions were signed out", async () => {
      const user = userEvent.setup();
      const bodies = acceptPasswordChange();
      await openAccountPage();

      const form = await changePassword(user, validChange);

      expect(await within(form).findByRole("status")).toHaveTextContent(
        "Your password changed. Your other sessions were signed out.",
      );
      expect(bodies).toEqual([
        {
          currentPassword: validChange.current,
          newPassword: validChange.password,
        },
      ]);
      expect(within(form).getByLabelText("Current password")).toHaveValue("");
      expect(within(form).getByLabelText("New password")).toHaveValue("");
      expect(within(form).getByLabelText("Confirm new password")).toHaveValue(
        "",
      );
    });
  });

  describe("timezone", () => {
    it("given a user with a timezone, then the field holds it, with a note that a change recomputes the hourly and daily values", async () => {
      stubBrowserTimezone("Asia/Tokyo");
      await openAccountPage({ ...member, timezone: "Europe/Paris" });

      const form = screen.getByRole("form", { name: "Timezone" });
      expect(
        within(form).getByRole("textbox", { name: "Timezone" }),
      ).toHaveValue("Europe/Paris");
      expect(form).toHaveTextContent(
        "Changing it recomputes your hourly and daily values in the background.",
      );
    });

    it("given a user without a timezone, then the field holds the zone of the browser", async () => {
      const user = userEvent.setup();
      stubBrowserTimezone("Asia/Tokyo");
      server.use(
        ...fakeAuth({ user: { ...member, timezone: null }, signedIn: true }),
      );
      renderRoute("/settings/account");
      // The first-login dialog asks for the timezone too: put it off.
      await screen.findByRole("dialog", { name: "Confirm your timezone" });
      await user.keyboard("{Escape}");
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });

      const form = screen.getByRole("form", { name: "Timezone" });
      expect(
        within(form).getByRole("textbox", { name: "Timezone" }),
      ).toHaveValue("Asia/Tokyo");
    });

    it("given the timezone part, when the user saves a zone, then the app stores it, says that it is saved and shows the dates of every page in the new zone", async () => {
      const user = userEvent.setup();
      const bodies = acceptPreferences();
      // Created on October 2 in Paris, and still on October 1 in New York.
      fakeTokens([{ ...dashboardToken, createdAt: "2026-10-01T23:30:00Z" }]);
      await openAccountPage({ ...member, timezone: "Europe/Paris" });

      const form = await saveTimezone(user, "America/New_York");

      expect(await within(form).findByRole("status")).toHaveTextContent(
        "Timezone saved.",
      );
      expect(bodies).toEqual([{ timezone: "America/New_York" }]);
      const navigation = screen.getByRole("navigation", { name: "Settings" });
      await user.click(
        within(navigation).getByRole("link", { name: "API tokens" }),
      );
      const table = await screen.findByRole("table", { name: "API tokens" });
      const [, row] = within(table).getAllByRole("row");
      expect(row && within(row).getAllByRole("cell")[3]).toHaveTextContent(
        "Oct 1, 2026",
      );
    });

    it("given the timezone part, when the API answers timezone_invalid, then the form shows its translated message", async () => {
      const user = userEvent.setup();
      server.use(
        http.patch(preferencesPath, () =>
          rejection({ status: 422, code: "timezone_invalid" }),
        ),
      );
      await openAccountPage();

      const form = await saveTimezone(user, "Mars/Olympus_Mons");

      expect(await within(form).findByRole("alert")).toHaveTextContent(
        "Verve does not know this timezone. Enter a name such as Europe/Paris.",
      );
    });

    it("given an empty field, when the user saves it, then the field says that it is required and nothing is sent", async () => {
      const user = userEvent.setup();
      const bodies = acceptPreferences();
      await openAccountPage();
      const form = screen.getByRole("form", { name: "Timezone" });
      const field = within(form).getByRole("textbox", { name: "Timezone" });

      await user.clear(field);
      await user.click(within(form).getByRole("button", { name: "Save" }));

      expect(field).toHaveAttribute("aria-invalid", "true");
      expect(field).toHaveAccessibleDescription("Enter a timezone.");
      expect(bodies).toEqual([]);
    });
  });
});
