import { screen, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { expect } from "vitest";

import type {
  CurrentUser,
  EffectiveHeartRate,
  Preferences,
  Profile,
} from "@/api/generated";
import { answerHeartRate, noHeartRate } from "@/test/heart-rate";
import { fakePreferences, noPreferences } from "@/test/preferences";
import { fakeProfile, noProfile } from "@/test/profile";
import { renderWithSession } from "@/test/render";
import { member } from "@/test/server";

interface PreferencesPageOptions {
  /** The preferences stored for the user of the session. */
  preferences?: Preferences;
  /** The profile of the user of the session. */
  profile?: Profile;
  /** The values that Apple Health holds for each field of the profile. */
  appleHealth?: Profile;
  /** The answers of the effective heart rate values, in order. */
  heartRate?: [EffectiveHeartRate, ...EffectiveHeartRate[]];
  /** The heading of the page, in the language of the app. */
  heading?: string;
  /** The user of the session, with the timezone of the preferences. */
  user?: CurrentUser;
}

/**
 * Opens the preferences page of a user with `preferences`, `profile` and
 * the effective heart rate values of `heartRate`, once its heading shows,
 * and returns the bodies of the PATCH requests of the preferences and of
 * the profile, and the requests of the effective heart rate values.
 */
export async function openPreferencesPage({
  preferences = noPreferences,
  profile = noProfile,
  appleHealth = noProfile,
  heartRate = [noHeartRate],
  heading = "Preferences",
  user = { ...member, timezone: preferences.timezone },
}: PreferencesPageOptions = {}) {
  const bodies = fakePreferences(preferences);
  const profileBodies = fakeProfile(profile, appleHealth);
  const heartRateRequests = answerHeartRate(...heartRate);
  const rendered = renderWithSession("/settings/preferences", user);
  await screen.findByRole("heading", { level: 1, name: heading });
  return { ...rendered, bodies, profileBodies, heartRateRequests };
}

/** The form of the section named `name`, once it shows. */
export function section(name: string) {
  return screen.findByRole("form", { name });
}

/** Saves the section of `form` with its button, named `name`. */
export async function save(user: UserEvent, form: HTMLElement, name = "Save") {
  await user.click(within(form).getByRole("button", { name }));
}

/** Replaces the text of `field` with `text`. */
export async function retype(
  user: UserEvent,
  field: HTMLElement,
  text: string,
) {
  await user.clear(field);
  await user.type(field, text);
}

/** Moves the focus with Tab until it reaches `target`. */
export async function tabTo(user: UserEvent, target: HTMLElement) {
  for (let i = 0; i < 80 && document.activeElement !== target; i++) {
    await user.tab();
  }
  expect(target).toHaveFocus();
}
