import { useId } from "react";
import { useTranslation } from "react-i18next";

import { describedBy } from "@/components/form/described-by";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";

/**
 * `value`, or null for the empty string, which stands for the default in
 * the select of a preference.
 */
export function orNull<V extends string>(value: V | ""): V | null {
  return value === "" ? null : value;
}

/** An option of a preference, by the value that the API takes. */
export interface PreferenceOption<V extends string> {
  value: V;
  /** The translated name of the value. */
  label: string;
}

interface PreferenceSelectProps<V extends string> {
  label: string;
  /** The chosen value, or the empty string for the default. */
  value: V | "";
  onChange: (value: V | "") => void;
  /** The translated name of the value that the default gives. */
  defaultLabel: string;
  options: readonly PreferenceOption<V>[];
  /** A text next to the select, such as the preview of a unit. */
  description?: string | undefined;
  /** The error that the API answered about the preference. */
  error?: string | undefined;
}

/**
 * The select of a preference. Its first option is the default, the empty
 * string, named after the value that it gives and marked as the default, so
 * that a preference without a value shows what it gets, and the user can go
 * back to it.
 */
export function PreferenceSelect<V extends string>({
  label,
  value,
  onChange,
  defaultLabel,
  options,
  description,
  error,
}: PreferenceSelectProps<V>) {
  const { t } = useTranslation();
  const id = useId();
  const descriptionId = `${id}-description`;
  const errorId = `${id}-error`;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <NativeSelect
          id={id}
          className="w-full max-w-60 min-w-0 [&>select]:h-11 [&>select]:text-base md:[&>select]:text-sm"
          value={value}
          aria-invalid={error !== undefined}
          aria-describedby={describedBy(
            description === undefined ? undefined : descriptionId,
            error === undefined ? undefined : errorId,
          )}
          onChange={(event) => {
            onChange(event.target.value as V | "");
          }}
        >
          <NativeSelectOption value="">
            {t("preferences.default", { value: defaultLabel })}
          </NativeSelectOption>
          {options.map((option) => (
            <NativeSelectOption key={option.value} value={option.value}>
              {option.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        {description !== undefined && (
          <span id={descriptionId} className="text-sm text-muted-foreground">
            {description}
          </span>
        )}
      </div>
      {error !== undefined && (
        <p id={errorId} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
