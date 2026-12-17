import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Preferences } from "@/api/generated";
import { useAppForm } from "@/components/form/app-form";
import { TimezoneField } from "@/components/form/timezone-field";
import {
  firstError,
  isWholeNumberIn,
  PreferenceNumber,
} from "@/components/preferences/preference-number";
import {
  type PreferenceOption,
  PreferenceSelect,
} from "@/components/preferences/preference-select";
import { PreferencesSection } from "@/components/preferences/preferences-section";
import { saveErrors } from "@/components/preferences/problem-field";
import { useSavePreferences } from "@/components/preferences/use-save-preferences";
import { formatDate, formatNumber } from "@/i18n/format";
import { browserTimezone } from "@/lib/timezone";

type WeekStart = NonNullable<Preferences["weekStart"]>;

/** The values of the form, the empty string or null standing for the default. */
interface TimeValues {
  timezone: string;
  weekStart: WeekStart | "";
  /** The start hour of the sleep window, from "0" to "23". */
  sleepWindowStart: string;
  /** The text of the stale threshold, in hours. */
  staleThresholdHours: string | null;
}

/** The hour that starts the sleep window without a preference (FR-5). */
const defaultSleepWindowStart = 18;

/** The stale threshold without a preference, and its range (FR-12). */
const staleThreshold = { default: 24, min: 1, max: 168 };

/** The codes of the API about each field of the section. */
const fieldCodes = {
  timezone: "timezone_invalid",
  weekStart: "week_start_invalid",
  sleepWindowStart: "sleep_window_start_invalid",
  staleThresholdHours: "stale_threshold_hours_invalid",
} as const;

/**
 * The values of the form for `preferences`: the timezone of the user, or the
 * one of the browser while they have none.
 */
function timeValues(preferences: Preferences): TimeValues {
  return {
    timezone: preferences.timezone ?? browserTimezone(),
    weekStart: preferences.weekStart ?? "",
    sleepWindowStart:
      preferences.sleepWindowStart === null
        ? ""
        : String(preferences.sleepWindowStart),
    staleThresholdHours:
      preferences.staleThresholdHours === null
        ? null
        : String(preferences.staleThresholdHours),
  };
}

function weekStartNames(t: TFunction): Record<WeekStart, string> {
  return {
    monday: t("preferences.time.weekdays.monday"),
    sunday: t("preferences.time.weekdays.sunday"),
  };
}

/**
 * The hour of the day `hour` as the language `lng` writes it, such as
 * "6:00 PM" in English and "18:00" in French. An hour of the day reads the
 * same in the timezone of the user as in UTC, so it is written from that
 * hour in UTC, which no change of offset can shift.
 */
function hourOfDay(hour: number, lng: string) {
  return formatDate(new Date(Date.UTC(2000, 0, 1, hour)), lng, {
    timeStyle: "short",
    timeZone: "UTC",
  });
}

/** The hours of the day, from midnight, as `lng` writes them. */
function hoursOfDay(lng: string): PreferenceOption<string>[] {
  return Array.from({ length: 24 }, (_, hour) => ({
    value: String(hour),
    label: hourOfDay(hour, lng),
  }));
}

interface TimeSectionProps {
  /** The preferences of the user, as the page loaded them. */
  preferences: Preferences;
}

/**
 * The Time section of the preferences: the timezone, in the field of the
 * account page of M1 with its note on the recomputation, the week start, the
 * start of the sleep window as an hour of the day, and the stale threshold
 * in hours. Saving sends the four preferences, and a new timezone moves the
 * dates of every page at once.
 */
export function TimeSection({ preferences }: TimeSectionProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const save = useSavePreferences();
  // The values as the page loaded them, so that saving another section,
  // which changes the cached preferences, keeps the edits of this one.
  const [defaultValues] = useState(() => timeValues(preferences));
  const form = useAppForm({
    defaultValues,
    onSubmit: ({ value }) => {
      save.mutate({
        body: {
          timezone: value.timezone,
          weekStart: value.weekStart === "" ? null : value.weekStart,
          sleepWindowStart:
            value.sleepWindowStart === ""
              ? null
              : Number(value.sleepWindowStart),
          staleThresholdHours:
            value.staleThresholdHours === null
              ? null
              : Number(value.staleThresholdHours),
        },
      });
    },
    // An edited section is no longer the saved one.
    listeners: {
      onChange: () => {
        save.reset();
      },
    },
  });
  const errors = saveErrors(save.error, fieldCodes, i18n);
  const weekStarts = weekStartNames(t);

  return (
    <PreferencesSection
      title={t("preferences.time.title")}
      onSubmit={() => {
        void form.handleSubmit();
      }}
      saving={save.isPending}
      saved={save.isSuccess ? t("preferences.time.saved") : undefined}
      error={errors.section}
    >
      <TimezoneField
        form={form}
        fields={{ timezone: "timezone" }}
        description={t("preferences.time.timezoneNote")}
        error={errors.field("timezone")}
      />
      <form.Field name="weekStart">
        {(field) => (
          <PreferenceSelect
            label={t("preferences.time.weekStart")}
            value={field.state.value}
            onChange={field.handleChange}
            defaultLabel={weekStarts.monday}
            options={[
              { value: "monday", label: weekStarts.monday },
              { value: "sunday", label: weekStarts.sunday },
            ]}
            error={errors.field("weekStart")}
          />
        )}
      </form.Field>
      <form.Field name="sleepWindowStart">
        {(field) => (
          <PreferenceSelect
            label={t("preferences.time.sleepWindowStart")}
            value={field.state.value}
            onChange={field.handleChange}
            defaultLabel={hourOfDay(defaultSleepWindowStart, lng)}
            options={hoursOfDay(lng)}
            description={t("preferences.time.sleepWindowNote")}
            error={errors.field("sleepWindowStart")}
          />
        )}
      </form.Field>
      <form.Field
        name="staleThresholdHours"
        validators={{
          onChange: ({ value }) =>
            value === null ||
            isWholeNumberIn(value, staleThreshold.min, staleThreshold.max)
              ? undefined
              : t("preferences.wholeNumberRange", {
                  min: formatNumber(staleThreshold.min, lng),
                  max: formatNumber(staleThreshold.max, lng),
                }),
        }}
      >
        {(field) => (
          <PreferenceNumber
            label={t("preferences.time.staleThreshold")}
            hint={t("preferences.time.staleThresholdNote")}
            value={field.state.value}
            defaultValue={staleThreshold.default}
            onChange={field.handleChange}
            onBlur={field.handleBlur}
            error={
              (field.state.meta.isTouched
                ? firstError(field.state.meta.errors)
                : undefined) ?? errors.field("staleThresholdHours")
            }
          />
        )}
      </form.Field>
    </PreferencesSection>
  );
}
