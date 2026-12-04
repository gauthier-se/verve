import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import {
  listSessionsQueryKey,
  revokeOtherSessionsMutation,
} from "@/api/generated/@tanstack/react-query.gen";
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

/**
 * The action that signs out every session of the user but the current one,
 * behind a confirmation. The confirmation stays open until the sessions are
 * revoked and the list of sessions is fresh, or with the error of a request
 * that failed.
 */
export function RevokeOtherSessionsDialog() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const revoke = useMutation({
    ...revokeOtherSessionsMutation(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: listSessionsQueryKey() });
      setOpen(false);
    },
  });

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          revoke.reset();
        }
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="lg" className="min-h-11">
          {t("sessions.revokeOthers.action")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("sessions.revokeOthers.title")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("sessions.revokeOthers.description")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {revoke.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(revoke.error, i18n)}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel size="lg" className="min-h-11">
            {t("sessions.revokeOthers.cancel")}
          </AlertDialogCancel>
          <Button
            variant="destructive"
            size="lg"
            className="min-h-11"
            disabled={revoke.isPending}
            onClick={() => {
              revoke.mutate({});
            }}
          >
            {t("sessions.revokeOthers.confirm")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
