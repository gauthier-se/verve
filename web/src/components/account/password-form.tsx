import { useMutation } from "@tanstack/react-query";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { changePasswordMutationOptions } from "@/api/auth";
import { errorMessage } from "@/api/errors";
import { useAppForm } from "@/components/form/app-form";
import { NewPasswordFields } from "@/components/form/new-password-fields";
import { Button } from "@/components/ui/button";

/**
 * The password change of the user of the session: the current password, then
 * the new one twice. The server signs out every other session of the user,
 * which the form says once the password changed, emptied.
 */
export function PasswordForm() {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  // The passwords leave the mutation cache with the form.
  const change = useMutation({ ...changePasswordMutationOptions(), gcTime: 0 });
  const form = useAppForm({
    defaultValues: { currentPassword: "", password: "", confirmation: "" },
    onSubmit: ({ value, formApi }) => {
      change.mutate(
        {
          currentPassword: value.currentPassword,
          newPassword: value.password,
        },
        {
          onSuccess: () => {
            formApi.reset();
          },
        },
      );
    },
  });

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h2 id={headingId} className="font-heading text-lg font-medium">
        {t("account.password.title")}
      </h2>
      <form
        noValidate
        aria-labelledby={headingId}
        className="flex max-w-sm flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        {change.isSuccess && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("account.password.changed")}
          </p>
        )}
        {change.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(change.error, i18n)}
          </p>
        )}
        <form.AppField
          name="currentPassword"
          validators={{
            onChange: ({ value }) =>
              value === "" ? t("account.password.currentRequired") : undefined,
          }}
        >
          {(field) => (
            <field.TextField
              label={t("account.password.current")}
              type="password"
              autoComplete="current-password"
              maxLength={128}
            />
          )}
        </form.AppField>
        <NewPasswordFields
          form={form}
          fields={{ password: "password", confirmation: "confirmation" }}
          passwordLabel={t("account.password.new")}
          confirmationLabel={t("account.password.confirmation")}
          requiredMessage={t("account.password.newRequired")}
          mismatchMessage={t("account.password.mismatch")}
        />
        <Button
          type="submit"
          size="lg"
          className="min-h-11 self-start"
          disabled={change.isPending}
        >
          {t("account.password.submit")}
        </Button>
      </form>
    </section>
  );
}
