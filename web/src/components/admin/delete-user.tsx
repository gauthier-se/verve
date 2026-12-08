import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type { AdminUser } from "@/api/generated";
import { deleteUserMutation } from "@/api/generated/@tanstack/react-query.gen";
import { replaceListedUser } from "@/components/admin/listed-users";
import { useAppForm } from "@/components/form/app-form";
import {
  AlertDialogCancel,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { leaveSession } from "@/lib/session";

interface DeleteUserProps {
  user: AdminUser;
  /** Whether `user` is the admin of the session. */
  current: boolean;
  /** Closes the confirmation, once the deletion is accepted. */
  onDone: () => void;
}

/**
 * The confirmation of the deletion of the account of `user`, which says that
 * all their data will be removed and asks to type their username. Its button
 * stays disabled until the text is the username, exactly, case included. Once
 * the API accepted the deletion, the row shows the user being deleted, and
 * the confirmation closes. The deletion of the account of the admin of the
 * session ended their session, so the app leaves it for the login page, which
 * says that the account is being deleted, as the account page does. Until
 * then, the confirmation stays open, with the error of a deletion that failed.
 */
export function DeleteUser({ user, current, onDone }: DeleteUserProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const router = useRouter();
  const remove = useMutation({
    ...deleteUserMutation(),
    onSuccess: async (deleted) => {
      if (current) {
        await leaveSession(router, { accountDeleted: true });
        return;
      }
      replaceListedUser(queryClient, deleted);
      onDone();
    },
  });
  const matches = (confirmation: string) => confirmation === user.username;
  const form = useAppForm({
    defaultValues: { confirmation: "" },
    onSubmit: ({ value }) => {
      // Enter in the field submits the form, whatever its button.
      if (!matches(value.confirmation)) {
        return;
      }
      remove.mutate({
        path: { id: user.id },
        body: { confirmation: value.confirmation },
      });
    },
  });
  const values = { username: user.username };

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
        <AlertDialogTitle className="break-words">
          {current
            ? t("users.actions.delete.selfTitle")
            : t("users.actions.delete.title", values)}
        </AlertDialogTitle>
        <AlertDialogDescription>
          {current
            ? t("users.actions.delete.selfDescription")
            : t("users.actions.delete.description", values)}
        </AlertDialogDescription>
      </AlertDialogHeader>
      {remove.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(remove.error, i18n)}
        </p>
      )}
      <form.AppField name="confirmation">
        {(field) => (
          <field.TextField
            label={t("users.actions.delete.confirmation", values)}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
        )}
      </form.AppField>
      <AlertDialogFooter>
        <AlertDialogCancel size="lg" className="min-h-11">
          {t("users.actions.cancel")}
        </AlertDialogCancel>
        <form.Subscribe
          selector={(state) => matches(state.values.confirmation)}
        >
          {(confirmed) => (
            <Button
              type="submit"
              variant="destructive"
              size="lg"
              className="min-h-11"
              disabled={!confirmed || remove.isPending}
            >
              {t("users.actions.delete.action")}
            </Button>
          )}
        </form.Subscribe>
      </AlertDialogFooter>
    </form>
  );
}
