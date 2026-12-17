import { useSelector } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Preferences, Units } from "@/api/generated";
import { metaQueryOptions } from "@/api/meta";
import { useAppForm } from "@/components/form/app-form";
import {
  type PreferenceOption,
  PreferenceSelect,
} from "@/components/preferences/preference-select";
import { PreferencesSection } from "@/components/preferences/preferences-section";
import { saveErrors } from "@/components/preferences/problem-field";
import { useSavePreferences } from "@/components/preferences/use-save-preferences";
import { type Language, resolveLanguage } from "@/i18n/language";
import { previewUnit, type UnitDimension } from "@/units/preview";
import {
  localeUnitSystem,
  type ResolvedUnits,
  resolveUnits,
  type UnitSystem,
} from "@/units/resolve";

type Theme = NonNullable<Preferences["theme"]>;

/** A unit of the preferences, of any dimension. */
type Unit = ResolvedUnits[UnitDimension];

/** The override of each dimension, or the empty string for none. */
type UnitChoices = { [D in UnitDimension]: ResolvedUnits[D] | "" };

/** The values of the form, the empty string standing for the default. */
interface DisplayValues {
  language: Language | "";
  unitSystem: UnitSystem | "";
  units: UnitChoices;
  theme: Theme | "";
}

/** The units of each dimension, in the order of their options. */
const dimensionUnits: { readonly [D in UnitDimension]: ResolvedUnits[D][] } = {
  weight: ["kg", "lb", "st"],
  distance: ["km", "mi"],
  height: ["cm", "ftin"],
  energy: ["kcal", "kJ"],
  temperature: ["degC", "degF"],
  elevation: ["m", "ft"],
};

/** The dimensions, in the order of their selects. */
const dimensions = Object.keys(dimensionUnits) as UnitDimension[];

/** The codes of the API about each field of the section. */
const fieldCodes = {
  language: "language_unsupported",
  unitSystem: "unit_system_invalid",
  units: "units_invalid",
  theme: "theme_invalid",
} as const;

/** No override, for the units of a unit system alone. */
const noOverrides: Units = {
  weight: null,
  distance: null,
  height: null,
  energy: null,
  temperature: null,
  elevation: null,
};

/** `value`, or null for the empty string, which stands for the default. */
function orNull<V extends string>(value: V | ""): V | null {
  return value === "" ? null : value;
}

/** The values of the form for `preferences`. */
function displayValues(preferences: Preferences): DisplayValues {
  const { units } = preferences;
  return {
    language: preferences.language ?? "",
    unitSystem: preferences.unitSystem ?? "",
    units: {
      weight: units.weight ?? "",
      distance: units.distance ?? "",
      height: units.height ?? "",
      energy: units.energy ?? "",
      temperature: units.temperature ?? "",
      elevation: units.elevation ?? "",
    },
    theme: preferences.theme ?? "",
  };
}

/** The overrides of `units`, null for the dimensions without one. */
function overrides(units: UnitChoices): Units {
  return {
    weight: orNull(units.weight),
    distance: orNull(units.distance),
    height: orNull(units.height),
    energy: orNull(units.energy),
    temperature: orNull(units.temperature),
    elevation: orNull(units.elevation),
  };
}

/** The names of the languages, each in its own language. */
function languageNames(t: TFunction): Record<Language, string> {
  return {
    en: t("preferences.display.languages.en"),
    fr: t("preferences.display.languages.fr"),
  };
}

function unitSystemNames(t: TFunction): Record<UnitSystem, string> {
  return {
    metric: t("preferences.display.unitSystems.metric"),
    imperial: t("preferences.display.unitSystems.imperial"),
  };
}

function themeNames(t: TFunction): Record<Theme, string> {
  return {
    system: t("preferences.display.themes.system"),
    light: t("preferences.display.themes.light"),
    dark: t("preferences.display.themes.dark"),
  };
}

function dimensionNames(t: TFunction): Record<UnitDimension, string> {
  return {
    weight: t("preferences.display.dimensions.weight"),
    distance: t("preferences.display.dimensions.distance"),
    height: t("preferences.display.dimensions.height"),
    energy: t("preferences.display.dimensions.energy"),
    temperature: t("preferences.display.dimensions.temperature"),
    elevation: t("preferences.display.dimensions.elevation"),
  };
}

function unitNames(t: TFunction): Record<Unit, string> {
  return {
    kg: t("preferences.display.unitNames.kg"),
    lb: t("preferences.display.unitNames.lb"),
    st: t("preferences.display.unitNames.st"),
    km: t("preferences.display.unitNames.km"),
    mi: t("preferences.display.unitNames.mi"),
    cm: t("preferences.display.unitNames.cm"),
    ftin: t("preferences.display.unitNames.ftin"),
    kcal: t("preferences.display.unitNames.kcal"),
    kJ: t("preferences.display.unitNames.kJ"),
    degC: t("preferences.display.unitNames.degC"),
    degF: t("preferences.display.unitNames.degF"),
    m: t("preferences.display.unitNames.m"),
    ft: t("preferences.display.unitNames.ft"),
  };
}

/** The options of `values`, named by `names`. */
function optionsOf<V extends string>(
  values: readonly V[],
  names: Record<V, string>,
): PreferenceOption<V>[] {
  return values.map((value) => ({ value, label: names[value] }));
}

interface DisplaySectionProps {
  /** The preferences of the user, as the page loaded them. */
  preferences: Preferences;
}

/**
 * The Display section of the preferences: the language, the unit system
 * with an override per dimension, and the theme. Next to each unit, a
 * preview shows a value in the unit that the selection gives, before it is
 * saved. Saving sends the four preferences, the units as a whole object.
 */
export function DisplaySection({ preferences }: DisplaySectionProps) {
  const { t, i18n } = useTranslation();
  const { data: meta } = useQuery(metaQueryOptions());
  const save = useSavePreferences();
  // The values as the page loaded them, so that saving another section,
  // which changes the cached preferences, keeps the edits of this one.
  const [defaultValues] = useState(() => displayValues(preferences));
  const form = useAppForm({
    defaultValues,
    onSubmit: ({ value }) => {
      save.mutate({
        body: {
          language: orNull(value.language),
          unitSystem: orNull(value.unitSystem),
          units: overrides(value.units),
          theme: orNull(value.theme),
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
  const values = useSelector(form.store, (state) => state.values);
  const errors = saveErrors(save.error, fieldCodes, i18n);
  const unitsError = errors.field("units");
  const unitsErrorId = useId();

  const locale = navigator.language;
  const unitSystem = orNull(values.unitSystem);
  const systemUnits = resolveUnits({ unitSystem, units: noOverrides }, locale);
  const units = resolveUnits(
    { unitSystem, units: overrides(values.units) },
    locale,
  );
  const defaultLanguage = resolveLanguage({
    preference: null,
    browserLanguages: navigator.languages,
    defaultLanguage: meta?.defaultLanguage,
  });
  const languages = languageNames(t);
  const unitSystems = unitSystemNames(t);
  const themes = themeNames(t);
  const dimensionLabels = dimensionNames(t);
  const unitLabels = unitNames(t);

  return (
    <PreferencesSection
      title={t("preferences.display.title")}
      onSubmit={() => {
        void form.handleSubmit();
      }}
      saving={save.isPending}
      saved={save.isSuccess ? t("preferences.display.saved") : undefined}
      error={errors.section}
    >
      <form.Field name="language">
        {(field) => (
          <PreferenceSelect
            label={t("preferences.display.language")}
            value={field.state.value}
            onChange={field.handleChange}
            defaultLabel={languages[defaultLanguage]}
            options={optionsOf(["en", "fr"], languages)}
            error={errors.field("language")}
          />
        )}
      </form.Field>
      <form.Field name="unitSystem">
        {(field) => (
          <PreferenceSelect
            label={t("preferences.display.unitSystem")}
            value={field.state.value}
            onChange={field.handleChange}
            defaultLabel={unitSystems[localeUnitSystem(locale)]}
            options={optionsOf(["metric", "imperial"], unitSystems)}
            error={errors.field("unitSystem")}
          />
        )}
      </form.Field>
      <fieldset
        aria-describedby={unitsError === undefined ? undefined : unitsErrorId}
        className="flex min-w-0 flex-col gap-4"
      >
        <legend className="mb-4 font-medium">
          {t("preferences.display.units")}
        </legend>
        {unitsError !== undefined && (
          <p id={unitsErrorId} className="text-sm text-destructive">
            {unitsError}
          </p>
        )}
        {dimensions.map((dimension) => (
          <form.Field key={dimension} name={`units.${dimension}`}>
            {(field) => (
              <PreferenceSelect<Unit>
                label={dimensionLabels[dimension]}
                value={field.state.value}
                onChange={field.handleChange}
                defaultLabel={unitLabels[systemUnits[dimension]]}
                options={optionsOf<Unit>(dimensionUnits[dimension], unitLabels)}
                description={previewUnit(dimension, units, i18n.language)}
              />
            )}
          </form.Field>
        ))}
      </fieldset>
      <form.Field name="theme">
        {(field) => (
          <PreferenceSelect
            label={t("preferences.display.theme")}
            value={field.state.value}
            onChange={field.handleChange}
            defaultLabel={themes.system}
            options={optionsOf(["system", "light", "dark"], themes)}
            error={errors.field("theme")}
          />
        )}
      </form.Field>
    </PreferencesSection>
  );
}
