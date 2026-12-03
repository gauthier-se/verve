import { useMutation } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { deleteAccountMutationOptions } from "@/api/auth";
import { errorMessage } from "@/api/errors";
import { useAppForm } from "@/components/form/app-form";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { leaveSession } from "@/lib/session";

/**
 * The deletion of the account of the user of the session, behind a
 * confirmation that says what it removes and asks their password.
 */
export function DeleteAccount() {
  const { t } = useTranslation();
  const headingId = useId();

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h2 id={headingId} className="font-heading text-lg font-medium">
          {t("account.delete.title")}
        </h2>
        <p className="text-muted-foreground">
          {t("account.delete.description")}
        </p>
      </div>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button
            variant="destructive"
            size="lg"
            className="min-h-11 self-start"
          >
            {t("account.delete.open")}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <DeleteAccountForm />
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/**
 * The content of the confirmation, which unmounts with it, its password and
 * its error with it. Once the server accepted the deletion, which ended the
 * session, the app leaves the session for the login page, which says that the
 * account is being deleted. Until then, the confirmation stays open, with the
 * error of a deletion that failed.
 */
function DeleteAccountForm() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const remove = useMutation({
    ...deleteAccountMutationOptions(),
    gcTime: 0,
    onSuccess: () => leaveSession(router, { accountDeleted: true }),
  });
  const form = useAppForm({
    defaultValues: { password: "" },
    onSubmit: ({ value }) => {
      remove.mutate({ password: value.password });
    },
  });

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <AlertDialogHeader>
        <AlertDialogTitle>{t("account.delete.confirmTitle")}</AlertDialogTitle>
        <AlertDialogDescription>
          {t("account.delete.confirmDescription")}
        </AlertDialogDescription>
      </AlertDialogHeader>
      {remove.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(remove.error, i18n)}
        </p>
      )}
      <form.AppField
        name="password"
        validators={{
          onChange: ({ value }) =>
            value === "" ? t("account.delete.passwordRequired") : undefined,
        }}
      >
        {(field) => (
          <field.TextField
            label={t("account.delete.password")}
            type="password"
            autoComplete="current-password"
            maxLength={128}
          />
        )}
      </form.AppField>
      <AlertDialogFooter>
        <AlertDialogCancel size="lg" className="min-h-11">
          {t("account.delete.cancel")}
        </AlertDialogCancel>
        <Button
          type="submit"
          variant="destructive"
          size="lg"
          className="min-h-11"
          disabled={remove.isPending}
        >
          {t("account.delete.confirm")}
        </Button>
      </AlertDialogFooter>
    </form>
  );
}
