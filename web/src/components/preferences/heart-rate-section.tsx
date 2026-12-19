import { useSelector } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type {
  EffectiveHeartRate,
  HeartRate,
  Preferences,
} from "@/api/generated";
import { getHeartRateOptions } from "@/api/generated/@tanstack/react-query.gen";
import { touchedError, useAppForm } from "@/components/form/app-form";
import { describedBy } from "@/components/form/described-by";
import {
  isWholeNumberIn,
  UseDefaultButton,
} from "@/components/preferences/preference-number";
import {
  orNull,
  PreferenceSelect,
} from "@/components/preferences/preference-select";
import { PreferencesSection } from "@/components/preferences/preferences-section";
import { saveErrors } from "@/components/preferences/save-errors";
import { useSavePreferences } from "@/components/preferences/use-save-preferences";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatNumber } from "@/i18n/format";

type ZoneMethod = NonNullable<HeartRate["zoneMethod"]>;

/** The values of the form, the empty string or null standing for the default. */
interface HeartRateValues {
  /** The manual maximum in bpm, or empty for the estimate. */
  maxHeartRate: string;
  /** The manual resting heart rate in bpm, or empty for the median. */
  restingHeartRate: string;
  zoneMethod: ZoneMethod | "";
  /** The 5 lower bounds of the zones, or null for the default percents. */
  zoneBounds: string[] | null;
}

/** The ranges of the settings (FR-8), the bounds in percent or in bpm. */
const ranges = {
  maxHeartRate: { min: 100, max: 240 },
  restingHeartRate: { min: 30, max: 120 },
  percentBounds: { min: 1, max: 100 },
  bpmBounds: { min: 30, max: 240 },
} as const;

/** The lower bounds of the zones without a value, in percent. */
const defaultBounds = ["50", "60", "70", "80", "90"];

/** The bounds of the custom method before the user types them, in bpm. */
const emptyBounds = ["", "", "", "", ""];

/** The values of the form for `heartRate`. */
function heartRateValues(heartRate: HeartRate): HeartRateValues {
  return {
    maxHeartRate:
      heartRate.maxHeartRate === null ? "" : String(heartRate.maxHeartRate),
    restingHeartRate:
      heartRate.restingHeartRate === null
        ? ""
        : String(heartRate.restingHeartRate),
    zoneMethod: heartRate.zoneMethod ?? "",
    zoneBounds: heartRate.zoneBounds?.map(String) ?? null,
  };
}

/** The number of `text`, or null when it is empty. */
function wholeOrNull(text: string): number | null {
  return text === "" ? null : Number(text);
}

/** The range of the bounds of `method`: in bpm for custom, else in percent. */
function boundsRange(method: ZoneMethod | "") {
  return method === "custom" ? ranges.bpmBounds : ranges.percentBounds;
}

/** Whether `bounds` are 5 whole numbers of `range` that strictly increase. */
function areBounds(
  bounds: string[],
  { min, max }: { min: number; max: number },
) {
  return (
    bounds.length === 5 &&
    bounds.every((bound) => isWholeNumberIn(bound, min, max)) &&
    bounds.every(
      (bound, index) =>
        index === 0 || Number(bound) > Number(bounds[index - 1]),
    )
  );
}

function zoneMethodNames(t: TFunction): Record<ZoneMethod, string> {
  return {
    percent_max: t("preferences.heartRate.zoneMethods.percentMax"),
    karvonen: t("preferences.heartRate.zoneMethods.karvonen"),
    custom: t("preferences.heartRate.zoneMethods.custom"),
  };
}

interface HeartRateSectionProps {
  /** The preferences of the user, as the page loaded them. */
  preferences: Preferences;
}

/**
 * The Heart rate section of the preferences: the effective values that the
 * workouts use, with their origin, the zones in bpm and the suggested
 * maximum, then the manual maximum and resting heart rates, the zone method
 * and the 5 lower bounds of the zones, in percent or in bpm for the custom
 * method. Saving sends the settings as a whole object.
 */
export function HeartRateSection({ preferences }: HeartRateSectionProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const save = useSavePreferences();
  const maxRef = useRef<HTMLInputElement>(null);
  // The values as the page loaded them, so that saving another section,
  // which changes the cached preferences, keeps the edits of this one.
  const [defaultValues] = useState(() =>
    heartRateValues(preferences.heartRate),
  );
  const form = useAppForm({
    defaultValues,
    onSubmit: ({ value }) => {
      save.mutate({
        body: {
          heartRate: {
            maxHeartRate: wholeOrNull(value.maxHeartRate),
            restingHeartRate: wholeOrNull(value.restingHeartRate),
            zoneMethod: orNull(value.zoneMethod),
            zoneBounds: value.zoneBounds?.map(Number) ?? null,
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
  // heart_rate_invalid is about the settings as a whole, which is the section.
  const errors = saveErrors(save.error, {}, i18n);
  const methods = zoneMethodNames(t);
  const method = useSelector(form.store, (state) => state.values.zoneMethod);

  /** The validator of a manual value of whole bpm in `range`. */
  const wholeNumberIn =
    ({ min, max }: { min: number; max: number }) =>
    ({ value }: { value: string }) =>
      value === "" || isWholeNumberIn(value, min, max)
        ? undefined
        : t("preferences.wholeNumberRange", {
            min: formatNumber(min, lng),
            max: formatNumber(max, lng),
          });

  return (
    <PreferencesSection
      title={t("preferences.heartRate.title")}
      onSubmit={() => {
        void form.handleSubmit();
      }}
      saving={save.isPending}
      saved={save.isSuccess ? t("preferences.heartRate.saved") : undefined}
      error={errors.section}
    >
      <EffectiveValues
        onUseSuggestion={(suggestion) => {
          form.setFieldValue("maxHeartRate", String(suggestion));
          maxRef.current?.focus();
        }}
      />
      <form.AppField
        name="maxHeartRate"
        validators={{ onChange: wholeNumberIn(ranges.maxHeartRate) }}
      >
        {(field) => (
          <field.TextField
            ref={maxRef}
            label={t("preferences.heartRate.manualMax")}
            description={t("preferences.heartRate.manualMaxNote")}
            inputMode="numeric"
            autoComplete="off"
            className="w-32"
          />
        )}
      </form.AppField>
      <form.AppField
        name="restingHeartRate"
        validators={{ onChange: wholeNumberIn(ranges.restingHeartRate) }}
      >
        {(field) => (
          <field.TextField
            label={t("preferences.heartRate.manualResting")}
            description={t("preferences.heartRate.manualRestingNote")}
            inputMode="numeric"
            autoComplete="off"
            className="w-32"
          />
        )}
      </form.AppField>
      <form.Field name="zoneMethod">
        {(field) => (
          <PreferenceSelect
            label={t("preferences.heartRate.zoneMethod")}
            value={field.state.value}
            onChange={(method) => {
              const wasCustom = field.state.value === "custom";
              const isCustom = method === "custom";
              field.handleChange(method);
              // Bounds in percent and bounds in bpm never stand for one
              // another: the custom method asks for its bounds in bpm, and
              // leaving it gives the default percents back.
              if (wasCustom !== isCustom) {
                form.setFieldValue(
                  "zoneBounds",
                  isCustom ? emptyBounds : null,
                  { dontUpdateMeta: true },
                );
              }
            }}
            defaultLabel={methods.percent_max}
            options={(["percent_max", "karvonen", "custom"] as const).map(
              (method) => ({ value: method, label: methods[method] }),
            )}
          />
        )}
      </form.Field>
      <form.Field
        name="zoneBounds"
        validators={{
          onChangeListenTo: ["zoneMethod"],
          onChange: ({ value, fieldApi }) => {
            const range = boundsRange(
              fieldApi.form.getFieldValue("zoneMethod"),
            );
            return value === null || areBounds(value, range)
              ? undefined
              : t("preferences.heartRate.boundsRange", {
                  min: formatNumber(range.min, lng),
                  max: formatNumber(range.max, lng),
                });
          },
        }}
      >
        {(field) => (
          <ZoneBoundsField
            custom={method === "custom"}
            value={field.state.value}
            onChange={field.handleChange}
            onBlur={field.handleBlur}
            error={touchedError(field.state.meta)}
          />
        )}
      </form.Field>
    </PreferencesSection>
  );
}

interface EffectiveValuesProps {
  /** Copies the suggested maximum into the manual maximum. */
  onUseSuggestion: (suggestion: number) => void;
}

/**
 * The effective values of the saved settings, as the server computes them
 * for the workouts: the maximum and the resting heart rate with their
 * origin, the suggested maximum, and the zones in bpm. Without a maximum,
 * they ask for a date of birth, in the Profile section, or a manual value.
 */
function EffectiveValues({ onUseSuggestion }: EffectiveValuesProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const effective = useQuery(getHeartRateOptions());

  if (effective.isError) {
    return (
      <p className="text-sm text-destructive">
        {errorMessage(effective.error, i18n)}
      </p>
    );
  }
  if (effective.data === undefined) {
    return null;
  }
  const { maxHeartRate, restingHeartRate, zones, suggestedMaxHeartRate } =
    effective.data;
  const bpm = (value: number) => formatNumber(value, lng);

  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-lg border p-4">
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="font-medium">{t("preferences.heartRate.maximum")}</dt>
        <dd className="text-muted-foreground">
          {maxText(t, maxHeartRate, bpm)}
        </dd>
        <dt className="font-medium">{t("preferences.heartRate.resting")}</dt>
        <dd className="text-muted-foreground">
          {restingText(t, restingHeartRate, bpm)}
        </dd>
      </dl>
      {maxHeartRate === null && (
        <p className="text-sm">
          {t("preferences.heartRate.noMaximum")}{" "}
          <Link
            to="/settings/preferences"
            hash="profile"
            className="inline-flex min-h-11 items-center font-medium underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {t("preferences.heartRate.goToProfile")}
          </Link>
        </p>
      )}
      {suggestedMaxHeartRate !== null && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm">
            {t("preferences.heartRate.suggestion", {
              value: bpm(suggestedMaxHeartRate),
            })}
          </p>
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="min-h-11"
            onClick={() => {
              onUseSuggestion(suggestedMaxHeartRate);
            }}
          >
            {t("preferences.heartRate.useSuggestion", {
              value: bpm(suggestedMaxHeartRate),
            })}
          </Button>
        </div>
      )}
      {zones !== null ? (
        <ol
          aria-label={t("preferences.heartRate.zones")}
          className="flex flex-col gap-1 text-sm"
        >
          {zones.map((lower, index) => {
            const zone = formatNumber(index + 1, lng);
            const next = zones[index + 1];
            return (
              <li key={zone}>
                {next === undefined
                  ? t("preferences.heartRate.zoneFrom", {
                      zone,
                      min: bpm(lower),
                    })
                  : t("preferences.heartRate.zoneRange", {
                      zone,
                      min: bpm(lower),
                      max: bpm(Math.max(lower, next - 1)),
                    })}
              </li>
            );
          })}
        </ol>
      ) : (
        maxHeartRate !== null && (
          <p className="text-sm">{t("preferences.heartRate.needsResting")}</p>
        )
      )}
    </div>
  );
}

/** The effective maximum with its origin, or that it is unknown. */
function maxText(
  t: TFunction,
  max: EffectiveHeartRate["maxHeartRate"],
  bpm: (value: number) => string,
) {
  if (max === null) {
    return t("preferences.heartRate.unknown");
  }
  return max.origin === "manual"
    ? t("preferences.heartRate.manual", { value: bpm(max.value) })
    : t("preferences.heartRate.estimated", { value: bpm(max.value) });
}

/** The effective resting heart rate with its origin, or that it is unknown. */
function restingText(
  t: TFunction,
  resting: EffectiveHeartRate["restingHeartRate"],
  bpm: (value: number) => string,
) {
  if (resting === null) {
    return t("preferences.heartRate.unknownResting");
  }
  return resting.origin === "manual"
    ? t("preferences.heartRate.manual", { value: bpm(resting.value) })
    : t("preferences.heartRate.median", { value: bpm(resting.value) });
}

interface ZoneBoundsFieldProps {
  /** Whether the bounds are in bpm, for the custom method, without a default. */
  custom: boolean;
  /** The bounds as typed, or null for the default percents. */
  value: string[] | null;
  onChange: (value: string[] | null) => void;
  onBlur: () => void;
  error: string | undefined;
}

/**
 * The 5 lower bounds of the zones, in percent or in bpm. Without a value,
 * they show the default percents, marked as the default. With one, in
 * percent, a button gives them back to the default, and the focus to the
 * first bound.
 */
function ZoneBoundsField({
  custom,
  value,
  onChange,
  onBlur,
  error,
}: ZoneBoundsFieldProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const legendId = `${id}-legend`;
  const markerId = `${id}-default`;
  const errorId = `${id}-error`;
  const firstRef = useRef<HTMLInputElement>(null);
  const shown = value ?? defaultBounds;
  const label = custom
    ? t("preferences.heartRate.boundsBpm")
    : t("preferences.heartRate.boundsPercent");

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
        {shown.map((bound, index) => {
          const inputId = `${id}-zone-${String(index)}`;
          return (
            <div key={inputId} className="flex flex-col gap-2">
              <Label htmlFor={inputId}>
                {t("preferences.heartRate.zone", {
                  zone: formatNumber(index + 1, i18n.language),
                })}
              </Label>
              <Input
                ref={index === 0 ? firstRef : undefined}
                id={inputId}
                inputMode="numeric"
                autoComplete="off"
                value={bound}
                onChange={(event) => {
                  onChange(
                    shown.map((other, at) =>
                      at === index ? event.target.value : other,
                    ),
                  );
                }}
                onBlur={onBlur}
                aria-invalid={error !== undefined}
                aria-describedby={error === undefined ? undefined : errorId}
                className="h-11 w-16"
              />
            </div>
          );
        })}
        {value === null ? (
          <span
            id={markerId}
            className="flex min-h-11 items-center text-sm text-muted-foreground"
          >
            {t("preferences.defaultValue")}
          </span>
        ) : (
          !custom && (
            <UseDefaultButton
              label={label}
              onClick={() => {
                onChange(null);
                firstRef.current?.focus();
              }}
            />
          )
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
