import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import { updateAdminSettings, updatePreferences } from "@/api/generated";
import { getPreferencesQueryKey } from "@/api/generated/@tanstack/react-query.gen";
import { metaQueryOptions } from "@/api/meta";
import { useAppForm } from "@/components/form/app-form";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { showsPseudoLocale } from "@/i18n";
import {
  isSupportedLanguage,
  type Language,
  languageNames,
  supportedLanguages,
} from "@/i18n/language";
import { browserWeekStart } from "@/lib/week-start";
import { localeUnitSystem, type UnitSystem } from "@/units/resolve";

/** The unit systems, in the order of their options. */
const unitSystems: readonly UnitSystem[] = ["metric", "imperial"];

/** What the admin chose in the step. */
interface Choices {
  language: Language;
  unitSystem: UnitSystem;
}

interface StepSelectProps<V extends string> {
  label: string;
  value: V;
  onChange: (value: V) => void;
  /** The options, by the value that the API takes, with their names. */
  options: readonly { value: V; label: string }[];
}

/**
 * A labelled select of one of the choices of the step, which has no default
 * option, unlike the selects of the preferences page: setup stores a value.
 */
function StepSelect<V extends string>({
  label,
  value,
  onChange,
  options,
}: StepSelectProps<V>) {
  const id = useId();

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect
        id={id}
        className="w-full [&>select]:h-11 [&>select]:text-base md:[&>select]:text-sm"
        value={value}
        onChange={(event) => {
          onChange(event.target.value as V);
        }}
      >
        {options.map((option) => (
          <NativeSelectOption key={option.value} value={option.value}>
            {option.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  );
}

interface LanguageStepProps {
  /** Called once the choices are stored and the page shows the language. */
  onDone: () => void;
}

/**
 * Asks the admin their language, proposing the one of the page, and their
 * unit system, proposing the one of the browser region. Continuing stores
 * them as their preferences, with the week start of the browser locale, and
 * the language as the default language of the instance, and the page
 * switches to that language at once. Until both requests succeed, the step
 * keeps the choices and the page its language.
 */
export function LanguageStep({ onDone }: LanguageStepProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  // The proposals as the step opened, which the language that it switches
  // to once stored does not change.
  const [defaultValues] = useState<Choices>(() => ({
    language: isSupportedLanguage(i18n.resolvedLanguage)
      ? i18n.resolvedLanguage
      : "en",
    unitSystem: localeUnitSystem(navigator.language),
  }));
  const save = useMutation({
    mutationFn: async ({ language, unitSystem }: Choices) => {
      const { data: preferences } = await updatePreferences({
        body: { language, unitSystem, weekStart: browserWeekStart() },
        throwOnError: true,
      });
      await updateAdminSettings({
        body: { default_language: language },
        throwOnError: true,
      });
      return preferences;
    },
    onSuccess: async (preferences, { language }) => {
      // The pages of the session read the language from the cached
      // preferences, and the pages without a session from the metadata,
      // whose default language changed. This page has no session for the
      // app shell, so the step shows the language itself.
      queryClient.setQueryData(getPreferencesQueryKey(), preferences);
      void queryClient.invalidateQueries({
        queryKey: metaQueryOptions().queryKey,
      });
      if (!showsPseudoLocale(i18n)) {
        await i18n.changeLanguage(language);
      }
      onDone();
    },
  });
  const form = useAppForm({
    defaultValues,
    onSubmit: ({ value }) => {
      save.mutate(value);
    },
  });
  const languages = languageNames(t);

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <p className="text-muted-foreground">{t("setup.language.description")}</p>
      {save.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(save.error, i18n)}
        </p>
      )}
      <form.Field name="language">
        {(field) => (
          <StepSelect<Language>
            label={t("preferences.display.language")}
            value={field.state.value}
            onChange={field.handleChange}
            options={supportedLanguages.map((language) => ({
              value: language,
              label: languages[language],
            }))}
          />
        )}
      </form.Field>
      <form.Field name="unitSystem">
        {(field) => (
          <StepSelect<UnitSystem>
            label={t("preferences.display.unitSystem")}
            value={field.state.value}
            onChange={field.handleChange}
            options={unitSystems.map((unitSystem) => ({
              value: unitSystem,
              label: t(`preferences.display.unitSystems.${unitSystem}`),
            }))}
          />
        )}
      </form.Field>
      <Button
        type="submit"
        size="lg"
        className="min-h-11"
        disabled={save.isPending}
      >
        {t("setup.continue")}
      </Button>
    </form>
  );
}
