import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { type ReactNode, useId, useLayoutEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";

import type {
  Preferences,
  Profile,
  UpdateProfileInputBody,
} from "@/api/generated";
import {
  getHeartRateQueryKey,
  getProfileQueryKey,
  updateProfileMutation,
} from "@/api/generated/@tanstack/react-query.gen";
import { touchedError, useAppForm } from "@/components/form/app-form";
import { describedBy } from "@/components/form/described-by";
import { orNull } from "@/components/preferences/preference-select";
import { PreferencesSection } from "@/components/preferences/preferences-section";
import { saveErrors } from "@/components/preferences/save-errors";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { formatNumber } from "@/i18n/format";
import {
  compoundParts,
  type Conversion,
  joinCompound,
  metricConversion,
} from "@/units/convert";
import { splitCompound, unitFormatter } from "@/units/format";
import { type ResolvedUnits, resolveUnits } from "@/units/resolve";

type Sex = NonNullable<Profile["sex"]>["value"];

/** A height as the user types it, in cm or in feet and inches. */
type HeightText =
  | { unit: "cm"; centimeters: string }
  | { unit: "ftin"; feet: string; inches: string };

/** The values of the form, the empty string standing for no value. */
interface ProfileValues {
  /** The date of birth as YYYY-MM-DD. */
  dateOfBirth: string;
  sex: Sex | "";
  height: HeightText;
}

/** The range of the height, in meters (FR-7). */
const heightRange = { min: 0.5, max: 2.5 };

/** The first date of birth that the API takes. */
const firstDateOfBirth = "1900-01-01";

/** The codes of the API about each field of the section. */
const fieldCodes = {
  dateOfBirth: "date_of_birth_invalid",
  sex: "sex_invalid",
  height: "height_invalid",
} as const;

/** The id of the Profile section, which the Heart rate section links to. */
export const profileSectionId = "profile";

/** The type of the height in the catalog, in meters. */
const heightType = { unit: "m", dimension: "height" } as const;

/**
 * The conversion of heights, in meters, to the Height unit `unit`, by
 * default the one of `units`.
 */
function heightConversion(
  units: ResolvedUnits,
  unit: HeightText["unit"] = units.height,
): Conversion {
  return metricConversion(heightType, { ...units, height: unit });
}

/**
 * The text of a height of `meters` in the Height unit of `units`, as the
 * language `lng` writes numbers: cm to the tenth, or whole feet and inches.
 * Without a height, the fields are empty.
 */
function heightText(
  meters: number | null,
  units: ResolvedUnits,
  lng: string,
): HeightText {
  const display =
    meters === null ? null : heightConversion(units).toDisplay(meters);
  if (units.height === "cm") {
    return {
      unit: "cm",
      centimeters:
        display === null
          ? ""
          : formatNumber(display, lng, {
              maximumFractionDigits: 1,
              useGrouping: false,
            }),
    };
  }
  if (display === null) {
    return { unit: "ftin", feet: "", inches: "" };
  }
  const { whole, rest } = splitCompound("ftin", display);
  return { unit: "ftin", feet: String(whole), inches: String(rest) };
}

/** The number of `text`, digits with a decimal point or comma, or undefined. */
function parseDecimal(text: string): number | undefined {
  const trimmed = text.trim();
  return /^\d+(?:[.,]\d+)?$/.test(trimmed)
    ? Number(trimmed.replace(",", "."))
    : undefined;
}

/**
 * The height of `text`, in the unit it was typed in, in meters, to the
 * tenth of a millimeter: null when its fields are empty, and undefined when
 * it is not a height in the range of the API. Feet and inches take an empty
 * part as zero.
 */
function parseHeight(
  text: HeightText,
  units: ResolvedUnits,
): number | null | undefined {
  let display: number | undefined;
  if (text.unit === "cm") {
    if (text.centimeters.trim() === "") {
      return null;
    }
    display = parseDecimal(text.centimeters);
  } else {
    const feet = text.feet.trim() === "" ? 0 : parseDecimal(text.feet);
    const inches = text.inches.trim() === "" ? 0 : parseDecimal(text.inches);
    if (text.feet.trim() === "" && text.inches.trim() === "") {
      return null;
    }
    display =
      feet === undefined || inches === undefined || inches >= compoundParts.ftin
        ? undefined
        : joinCompound("ftin", feet, inches);
  }
  if (display === undefined) {
    return undefined;
  }
  const meters =
    Math.round(
      heightConversion(units, text.unit).fromDisplay(display) * 10_000,
    ) / 10_000;
  return meters >= heightRange.min && meters <= heightRange.max
    ? meters
    : undefined;
}

/**
 * Whether two heights are the same: the same meters, whatever the decimal
 * separator of their text, which follows the language, or the same text
 * when either is not a height.
 */
function sameHeight(a: HeightText, b: HeightText, units: ResolvedUnits) {
  const meters = parseHeight(a, units);
  const other = parseHeight(b, units);
  return meters === undefined || other === undefined
    ? JSON.stringify(a) === JSON.stringify(b)
    : meters === other;
}

/**
 * The typed height `text` in the Height unit of `units`: the saved height
 * of `saved` meters when the user left it as it was, so that a value of
 * Apple Health keeps following Apple Health, else the typed height, or the
 * saved one when it is not a height.
 */
function heightIn(
  text: HeightText,
  saved: number | null,
  units: ResolvedUnits,
  lng: string,
): HeightText {
  const typed = parseHeight(text, units);
  const before = heightText(saved, { ...units, height: text.unit }, lng);
  return typed === undefined || sameHeight(text, before, units)
    ? heightText(saved, units, lng)
    : heightText(typed, units, lng);
}

/** The values of the form for `profile`, the height in `units`. */
function profileValues(
  profile: Profile,
  units: ResolvedUnits,
  lng: string,
): ProfileValues {
  return {
    dateOfBirth: profile.dateOfBirth?.value ?? "",
    sex: profile.sex?.value ?? "",
    height: heightText(profile.height?.value ?? null, units, lng),
  };
}

/**
 * The body that saves `values`, edited from `saved`: the fields that the
 * user changed, a field emptied as null, which gives it back to Apple
 * Health. A field left as it is stays out, so that a value of Apple Health
 * keeps following Apple Health.
 */
function profileBody(
  values: ProfileValues,
  saved: ProfileValues,
  units: ResolvedUnits,
): UpdateProfileInputBody {
  const body: UpdateProfileInputBody = {};
  if (values.dateOfBirth !== saved.dateOfBirth) {
    body.dateOfBirth = values.dateOfBirth === "" ? null : values.dateOfBirth;
  }
  if (values.sex !== saved.sex) {
    body.sex = orNull(values.sex);
  }
  if (!sameHeight(values.height, saved.height, units)) {
    body.height = parseHeight(values.height, units) ?? null;
  }
  return body;
}

function sexNames(t: TFunction): Record<Sex | "", string> {
  return {
    "": t("preferences.profile.sexes.unknown"),
    female: t("preferences.profile.sexes.female"),
    male: t("preferences.profile.sexes.male"),
    not_specified: t("preferences.profile.sexes.notSpecified"),
  };
}

interface ProfileSectionProps {
  /** The preferences of the user, from which the Height unit comes. */
  preferences: Preferences;
  /** The profile of the user, as the API last answered it. */
  profile: Profile;
}

/**
 * The Profile section of the preferences: the date of birth, the sex and
 * the height in the Height unit of the user. A value of Apple Health is
 * marked so, and an emptied field gives the value back to Apple Health.
 * The section follows the Height unit at once, the typed height converted
 * and the other edits kept.
 */
export function ProfileSection({ preferences, profile }: ProfileSectionProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const units = useMemo(
    () => resolveUnits(preferences, navigator.language),
    [preferences],
  );
  const queryClient = useQueryClient();
  const save = useMutation({
    ...updateProfileMutation(),
    onSuccess: (answer) => {
      queryClient.setQueryData(getProfileQueryKey(), answer);
      // The maximum heart rate is estimated from the date of birth.
      void queryClient.invalidateQueries({ queryKey: getHeartRateQueryKey() });
    },
  });
  const saved = useMemo(
    () => profileValues(profile, units, lng),
    [profile, units, lng],
  );
  const form = useAppForm({
    defaultValues: saved,
    onSubmit: ({ value }) => {
      save.mutate(
        { body: profileBody(value, saved, units) },
        {
          onSuccess: (answer) => {
            form.reset(profileValues(answer, units, lng));
          },
        },
      );
    },
    // An edited section is no longer the saved one.
    listeners: {
      onChange: () => {
        save.reset();
      },
    },
  });
  // A new Height unit, from the Display section, converts the typed height
  // before the section paints, which is no edit of the user.
  useLayoutEffect(() => {
    const typed = form.getFieldValue("height");
    if (typed.unit !== units.height) {
      form.setFieldValue(
        "height",
        heightIn(typed, profile.height?.value ?? null, units, lng),
        { dontUpdateMeta: true, dontRunListeners: true },
      );
    }
  }, [form, units, profile, lng]);
  const errors = saveErrors(save.error, fieldCodes, i18n);
  const sexes = sexNames(t);
  const conversion = heightConversion(units);
  const format = unitFormatter(conversion.unit, lng);
  const heightRangeText = t("preferences.profile.heightRange", {
    min: format(conversion.toDisplay(heightRange.min)),
    max: format(conversion.toDisplay(heightRange.max)),
  });

  /** Whether the field `name` holds the value of Apple Health it loaded with. */
  const fromAppleHealth = (name: keyof ProfileValues, unchanged: boolean) =>
    profile[name]?.origin === "apple_health" && unchanged;

  return (
    <PreferencesSection
      id={profileSectionId}
      title={t("preferences.profile.title")}
      onSubmit={() => {
        void form.handleSubmit();
      }}
      saving={save.isPending}
      saved={save.isSuccess ? t("preferences.profile.saved") : undefined}
      error={errors.section}
    >
      <p className="text-sm text-muted-foreground">
        {t("preferences.profile.note")}
      </p>
      <form.Field name="dateOfBirth">
        {(field) => (
          <ProfileField
            label={t("preferences.profile.dateOfBirth")}
            fromAppleHealth={fromAppleHealth(
              "dateOfBirth",
              field.state.value === saved.dateOfBirth,
            )}
            error={errors.field("dateOfBirth")}
          >
            {(props) => (
              <Input
                {...props}
                type="date"
                min={firstDateOfBirth}
                value={field.state.value}
                onChange={(event) => {
                  field.handleChange(event.target.value);
                }}
                onBlur={field.handleBlur}
                className="h-11 w-full max-w-60"
              />
            )}
          </ProfileField>
        )}
      </form.Field>
      <form.Field name="sex">
        {(field) => (
          <ProfileField
            label={t("preferences.profile.sex")}
            fromAppleHealth={fromAppleHealth(
              "sex",
              field.state.value === saved.sex,
            )}
            note={
              field.state.value === "" || field.state.value === "not_specified"
                ? t("preferences.profile.averageNote")
                : undefined
            }
            error={errors.field("sex")}
          >
            {(props) => (
              <NativeSelect
                {...props}
                className="w-full max-w-60 min-w-0 [&>select]:h-11 [&>select]:text-base md:[&>select]:text-sm"
                value={field.state.value}
                onChange={(event) => {
                  field.handleChange(event.target.value as Sex | "");
                }}
                onBlur={field.handleBlur}
              >
                {(["", "female", "male", "not_specified"] as const).map(
                  (sex) => (
                    <NativeSelectOption key={sex} value={sex}>
                      {sexes[sex]}
                    </NativeSelectOption>
                  ),
                )}
              </NativeSelect>
            )}
          </ProfileField>
        )}
      </form.Field>
      <form.Field
        name="height"
        validators={{
          onChange: ({ value }) =>
            parseHeight(value, units) === undefined
              ? heightRangeText
              : undefined,
        }}
      >
        {(field) => (
          <HeightField
            value={field.state.value}
            onChange={field.handleChange}
            onBlur={field.handleBlur}
            fromAppleHealth={fromAppleHealth(
              "height",
              sameHeight(field.state.value, saved.height, units),
            )}
            error={touchedError(field.state.meta) ?? errors.field("height")}
          />
        )}
      </form.Field>
    </PreferencesSection>
  );
}

/** The props that a control of a field takes from it. */
interface ControlProps {
  id: string;
  "aria-invalid": boolean;
  "aria-describedby": string | undefined;
}

interface ProfileFieldProps {
  label: string;
  /** Whether the field shows the value of Apple Health, which it then says. */
  fromAppleHealth: boolean;
  /** A note under the field, which describes it. */
  note?: string | undefined;
  error: string | undefined;
  /** The control of the field, from its props. */
  children: (props: ControlProps) => ReactNode;
}

/**
 * A field of the profile: its label, its control, described by the mark of
 * a value of Apple Health, its note and its error.
 */
function ProfileField({
  label,
  fromAppleHealth,
  note,
  error,
  children,
}: ProfileFieldProps) {
  const { t } = useTranslation();
  const id = useId();
  const markerId = `${id}-apple-health`;
  const noteId = `${id}-note`;
  const errorId = `${id}-error`;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {children({
          id,
          "aria-invalid": error !== undefined,
          "aria-describedby": describedBy(
            fromAppleHealth ? markerId : undefined,
            note === undefined ? undefined : noteId,
            error === undefined ? undefined : errorId,
          ),
        })}
        {fromAppleHealth && (
          <span id={markerId} className="text-sm text-muted-foreground">
            {t("preferences.profile.fromAppleHealth")}
          </span>
        )}
      </div>
      {note !== undefined && (
        <p id={noteId} className="text-sm text-muted-foreground">
          {note}
        </p>
      )}
      {error !== undefined && (
        <p id={errorId} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

interface HeightFieldProps {
  value: HeightText;
  onChange: (value: HeightText) => void;
  onBlur: () => void;
  fromAppleHealth: boolean;
  error: string | undefined;
}

/**
 * The height, in a field of cm, or in a group of a field of feet and a
 * field of inches.
 */
function HeightField({
  value,
  onChange,
  onBlur,
  fromAppleHealth,
  error,
}: HeightFieldProps) {
  const { t } = useTranslation();
  const id = useId();
  const legendId = `${id}-legend`;
  const markerId = `${id}-apple-health`;
  const errorId = `${id}-error`;

  if (value.unit === "cm") {
    return (
      <ProfileField
        label={t("preferences.profile.heightCm")}
        fromAppleHealth={fromAppleHealth}
        error={error}
      >
        {(props) => (
          <Input
            {...props}
            inputMode="decimal"
            autoComplete="off"
            value={value.centimeters}
            onChange={(event) => {
              onChange({ unit: "cm", centimeters: event.target.value });
            }}
            onBlur={onBlur}
            className="h-11 w-32"
          />
        )}
      </ProfileField>
    );
  }

  const part = (name: "feet" | "inches") => (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`${id}-${name}`}>
        {name === "feet"
          ? t("preferences.profile.feet")
          : t("preferences.profile.inches")}
      </Label>
      <Input
        id={`${id}-${name}`}
        inputMode={name === "feet" ? "numeric" : "decimal"}
        autoComplete="off"
        value={value[name]}
        onChange={(event) => {
          onChange({ ...value, [name]: event.target.value });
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
        fromAppleHealth ? markerId : undefined,
        error === undefined ? undefined : errorId,
      )}
      className="flex min-w-0 flex-col gap-2"
    >
      <legend id={legendId} className="mb-2 text-sm font-medium">
        {t("preferences.profile.height")}
      </legend>
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        {part("feet")}
        {part("inches")}
        {fromAppleHealth && (
          <span
            id={markerId}
            className="flex min-h-11 items-center text-sm text-muted-foreground"
          >
            {t("preferences.profile.fromAppleHealth")}
          </span>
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
