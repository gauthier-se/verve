import { createFormHook, createFormHookContexts } from "@tanstack/react-form";
import { type ComponentProps, useId } from "react";

import { describedBy } from "@/components/form/described-by";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

const { fieldContext, formContext, useFieldContext } = createFormHookContexts();

/**
 * The error that a field shows: once it is touched, the first error of its
 * validators, which return the translated text of their errors.
 */
export function touchedError(meta: {
  isTouched: boolean;
  errors: readonly unknown[];
}): string | undefined {
  return meta.isTouched
    ? meta.errors.find((error): error is string => typeof error === "string")
    : undefined;
}

interface TextFieldProps extends Omit<
  ComponentProps<"input">,
  "id" | "name" | "value" | "onChange" | "onBlur"
> {
  label: string;
  /** A note under the input, which describes it. */
  description?: string | undefined;
  /**
   * An error from outside the validators of the field, such as the one that
   * the API answered about its value. It shows whether the field is touched
   * or not, unless the field has an error of its own.
   */
  error?: string | undefined;
}

/**
 * A labelled input bound to the field of its `form.AppField`, described by
 * its note when it has one. Once the field is touched, its first error
 * describes the input too, which is marked invalid, as `error` does.
 * Validators return the translated text of their errors.
 */
function TextField({
  label,
  description,
  error: externalError,
  className,
  ...props
}: TextFieldProps) {
  const field = useFieldContext<string>();
  const id = useId();
  const descriptionId = `${id}-description`;
  const errorId = `${id}-error`;
  const error = touchedError(field.state.meta) ?? externalError;

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        {...props}
        id={id}
        name={field.name}
        value={field.state.value}
        onChange={(event) => {
          field.handleChange(event.target.value);
        }}
        onBlur={field.handleBlur}
        aria-invalid={error !== undefined}
        aria-describedby={describedBy(
          description === undefined ? undefined : descriptionId,
          error === undefined ? undefined : errorId,
        )}
        className={cn("h-11", className)}
      />
      {description !== undefined && (
        <p id={descriptionId} className="text-sm text-muted-foreground">
          {description}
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

/**
 * The form hook of the app, whose fields render with `field.TextField`, and
 * `withFieldGroup`, which builds fields shared by several forms.
 */
export const { useAppForm, withFieldGroup } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: { TextField },
  formComponents: {},
});
