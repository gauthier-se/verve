import { useId, useRef } from "react";
import { useTranslation } from "react-i18next";

import { describedBy } from "@/components/preferences/described-by";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface PreferenceNumberProps {
  label: string;
  /** A note under the field, which describes it. */
  hint?: string;
  /** The text of the field, or null for the default. */
  value: string | null;
  /** The value that the default gives, which the field shows without one. */
  defaultValue: number;
  onChange: (value: string | null) => void;
  onBlur: () => void;
  /** The error of the field, from its validators or from the API. */
  error: string | undefined;
}

/**
 * The field of a whole number preference. Without a value, it shows the
 * value of the default, marked as the default. With one, a button gives the
 * preference back to its default, and the focus back to the field.
 */
export function PreferenceNumber({
  label,
  hint,
  value,
  defaultValue,
  onChange,
  onBlur,
  error,
}: PreferenceNumberProps) {
  const { t } = useTranslation();
  const id = useId();
  const hintId = `${id}-hint`;
  const markerId = `${id}-default`;
  const errorId = `${id}-error`;
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Input
          ref={inputRef}
          id={id}
          inputMode="numeric"
          autoComplete="off"
          value={value ?? String(defaultValue)}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          onBlur={onBlur}
          aria-invalid={error !== undefined}
          aria-describedby={describedBy(
            hint === undefined ? undefined : hintId,
            value === null ? markerId : undefined,
            error === undefined ? undefined : errorId,
          )}
          className="h-11 w-32"
        />
        {value === null ? (
          <span id={markerId} className="text-sm text-muted-foreground">
            {t("preferences.defaultValue")}
          </span>
        ) : (
          <UseDefaultButton
            label={label}
            onClick={() => {
              onChange(null);
              inputRef.current?.focus();
            }}
          />
        )}
      </div>
      {hint !== undefined && (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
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

interface UseDefaultButtonProps {
  /** The name of the field, which names the button. */
  label: string;
  onClick: () => void;
}

/** The button that gives the preference of the field `label` back to its default. */
export function UseDefaultButton({ label, onClick }: UseDefaultButtonProps) {
  const { t } = useTranslation();

  return (
    <Button
      type="button"
      variant="outline"
      size="lg"
      className="min-h-11"
      aria-label={t("preferences.useDefaultFor", { field: label })}
      onClick={onClick}
    >
      {t("preferences.useDefault")}
    </Button>
  );
}

/** Whether `text` is a whole number from `min` to `max`, digits only. */
export function isWholeNumberIn(text: string, min: number, max: number) {
  if (!/^\d+$/.test(text)) {
    return false;
  }
  const value = Number(text);
  return value >= min && value <= max;
}

/** The first error of a field that its validators give as a text. */
export function firstError(errors: readonly unknown[]): string | undefined {
  return errors.find((error): error is string => typeof error === "string");
}
