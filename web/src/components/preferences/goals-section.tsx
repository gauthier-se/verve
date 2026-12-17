import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Goals, Preferences } from "@/api/generated";
import { useAppForm } from "@/components/form/app-form";
import { describedBy } from "@/components/preferences/described-by";
import {
  firstError,
  isWholeNumberIn,
  PreferenceNumber,
  UseDefaultButton,
} from "@/components/preferences/preference-number";
import { PreferencesSection } from "@/components/preferences/preferences-section";
import { saveErrors } from "@/components/preferences/problem-field";
import { useSavePreferences } from "@/components/preferences/use-save-preferences";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDuration, formatNumber } from "@/i18n/format";

/** A sleep goal as the user types it, in hours and minutes. */
interface SleepGoal {
  hours: string;
  minutes: string;
}

/** The values of the form, null standing for the default of a goal. */
interface GoalsValues {
  steps: string | null;
  sleep: SleepGoal | null;
  exercise: string | null;
}

/** The default and the range of each goal (FR-10). */
const goalRanges = {
  steps: { default: 10_000, min: 1, max: 100_000 },
  sleepMinutes: { default: 480, min: 60, max: 960 },
  exerciseMinutesPerWeek: { default: 150, min: 1, max: 3_000 },
} as const satisfies Record<
  keyof Goals,
  { default: number; min: number; max: number }
>;

/** `minutes` as whole hours and the minutes past them. */
function sleepGoal(minutes: number): SleepGoal {
  return {
    hours: String(Math.floor(minutes / 60)),
    minutes: String(minutes % 60),
  };
}

/** The sleep goal of the default, which the fields show without a value. */
const defaultSleepGoal = sleepGoal(goalRanges.sleepMinutes.default);

/** The minutes of `goal`, or undefined when it is not whole hours and minutes. */
function sleepMinutes({ hours, minutes }: SleepGoal): number | undefined {
  if (!isWholeNumberIn(hours, 0, 24) || !isWholeNumberIn(minutes, 0, 59)) {
    return undefined;
  }
  return Number(hours) * 60 + Number(minutes);
}

/** The values of the form for `goals`. */
function goalsValues(goals: Goals): GoalsValues {
  return {
    steps: goals.steps === null ? null : String(goals.steps),
    sleep: goals.sleepMinutes === null ? null : sleepGoal(goals.sleepMinutes),
    exercise:
      goals.exerciseMinutesPerWeek === null
        ? null
        : String(goals.exerciseMinutesPerWeek),
  };
}

interface GoalsSectionProps {
  /** The preferences of the user, as the page loaded them. */
  preferences: Preferences;
}

/**
 * The Goals section of the preferences: the daily steps, the sleep goal in
 * hours and minutes, and the weekly exercise minutes. Saving sends the goals
 * as a whole object, the sleep goal in minutes.
 */
export function GoalsSection({ preferences }: GoalsSectionProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const save = useSavePreferences();
  // The values as the page loaded them, so that saving another section,
  // which changes the cached preferences, keeps the edits of this one.
  const [defaultValues] = useState(() => goalsValues(preferences.goals));
  const form = useAppForm({
    defaultValues,
    onSubmit: ({ value }) => {
      save.mutate({
        body: {
          goals: {
            steps: value.steps === null ? null : Number(value.steps),
            sleepMinutes:
              value.sleep === null ? null : (sleepMinutes(value.sleep) ?? null),
            exerciseMinutesPerWeek:
              value.exercise === null ? null : Number(value.exercise),
          },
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
  // goals_invalid is about the goals as a whole, which is the section.
  const errors = saveErrors(save.error, {}, i18n);

  /** The validator of a goal of whole numbers from `min` to `max`. */
  const wholeNumberIn =
    ({ min, max }: { min: number; max: number }) =>
    ({ value }: { value: string | null }) =>
      value === null || isWholeNumberIn(value, min, max)
        ? undefined
        : t("preferences.wholeNumberRange", {
            min: formatNumber(min, lng),
            max: formatNumber(max, lng),
          });

  return (
    <PreferencesSection
      title={t("preferences.goals.title")}
      onSubmit={() => {
        void form.handleSubmit();
      }}
      saving={save.isPending}
      saved={save.isSuccess ? t("preferences.goals.saved") : undefined}
      error={errors.section}
    >
      <form.Field
        name="steps"
        validators={{ onChange: wholeNumberIn(goalRanges.steps) }}
      >
        {(field) => (
          <PreferenceNumber
            label={t("preferences.goals.steps")}
            value={field.state.value}
            defaultValue={goalRanges.steps.default}
            onChange={field.handleChange}
            onBlur={field.handleBlur}
            error={
              field.state.meta.isTouched
                ? firstError(field.state.meta.errors)
                : undefined
            }
          />
        )}
      </form.Field>
      <form.Field
        name="sleep"
        validators={{
          onChange: ({ value }) => {
            if (value === null) {
              return undefined;
            }
            const minutes = sleepMinutes(value);
            const { min, max } = goalRanges.sleepMinutes;
            return minutes !== undefined && minutes >= min && minutes <= max
              ? undefined
              : t("preferences.goals.sleepRange", {
                  min: formatDuration(min * 60, lng),
                  max: formatDuration(max * 60, lng),
                });
          },
        }}
      >
        {(field) => (
          <SleepGoalField
            value={field.state.value}
            onChange={field.handleChange}
            onBlur={field.handleBlur}
            error={
              field.state.meta.isTouched
                ? firstError(field.state.meta.errors)
                : undefined
            }
          />
        )}
      </form.Field>
      <form.Field
        name="exercise"
        validators={{
          onChange: wholeNumberIn(goalRanges.exerciseMinutesPerWeek),
        }}
      >
        {(field) => (
          <PreferenceNumber
            label={t("preferences.goals.exercise")}
            value={field.state.value}
            defaultValue={goalRanges.exerciseMinutesPerWeek.default}
            onChange={field.handleChange}
            onBlur={field.handleBlur}
            error={
              field.state.meta.isTouched
                ? firstError(field.state.meta.errors)
                : undefined
            }
          />
        )}
      </form.Field>
    </PreferencesSection>
  );
}

interface SleepGoalFieldProps {
  /** The sleep goal as typed, or null for the default. */
  value: SleepGoal | null;
  onChange: (value: SleepGoal | null) => void;
  onBlur: () => void;
  error: string | undefined;
}

/**
 * The sleep goal, in a field of hours and a field of minutes. Without a
 * value, they show the default, marked as the default. With one, a button
 * gives the goal back to its default, and the focus to the hours.
 */
function SleepGoalField({
  value,
  onChange,
  onBlur,
  error,
}: SleepGoalFieldProps) {
  const { t } = useTranslation();
  const id = useId();
  const legendId = `${id}-legend`;
  const markerId = `${id}-default`;
  const errorId = `${id}-error`;
  const hoursRef = useRef<HTMLInputElement>(null);
  const shown = value ?? defaultSleepGoal;
  const label = t("preferences.goals.sleep");

  const part = (name: keyof SleepGoal, text: string) => (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`${id}-${name}`}>
        {name === "hours"
          ? t("preferences.goals.hours")
          : t("preferences.goals.minutes")}
      </Label>
      <Input
        ref={name === "hours" ? hoursRef : undefined}
        id={`${id}-${name}`}
        inputMode="numeric"
        autoComplete="off"
        value={text}
        onChange={(event) => {
          onChange({ ...shown, [name]: event.target.value });
        }}
        onBlur={onBlur}
        aria-invalid={error !== undefined}
        aria-describedby={error === undefined ? undefined : errorId}
        className="h-11 w-20"
      />
    </div>
  );

  return (
    <fieldset
      aria-labelledby={legendId}
      aria-describedby={describedBy(
        value === null ? markerId : undefined,
        error === undefined ? undefined : errorId,
      )}
      className="flex min-w-0 flex-col gap-2"
    >
      <legend id={legendId} className="mb-2 text-sm font-medium">
        {label}
      </legend>
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        {part("hours", shown.hours)}
        {part("minutes", shown.minutes)}
        {value === null ? (
          <span
            id={markerId}
            className="flex min-h-11 items-center text-sm text-muted-foreground"
          >
            {t("preferences.defaultValue")}
          </span>
        ) : (
          <UseDefaultButton
            label={label}
            onClick={() => {
              onChange(null);
              hoursRef.current?.focus();
            }}
          />
        )}
      </div>
      {error !== undefined && (
        <p id={errorId} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}
