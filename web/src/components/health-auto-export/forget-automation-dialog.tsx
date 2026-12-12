import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type RefObject, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import {
  deleteHealthAutoExportAutomationMutation,
  listHealthAutoExportAutomationsQueryKey,
} from "@/api/generated/@tanstack/react-query.gen";
import { useFocusAfterRevoke } from "@/components/sessions/focus-after-revoke";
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

interface ForgetAutomationDialogProps {
  /** The id of the automation, its automation-id header. */
  id: string;
  /** The name of the automation, as the table shows it. */
  name: string;
  /**
   * Takes the focus once the automation is forgotten: its row leaves the
   * page, with the forget action that had it.
   */
  focusAfterForget: RefObject<HTMLElement | null>;
}

/**
 * The forget action of an automation, behind a confirmation that explains
 * that an automation still active in the app comes back with its next
 * request. Once the API forgot it and the list of automations is fresh, the
 * confirmation closes and the focus moves to `focusAfterForget`. Until then,
 * the confirmation stays open, with the error of a forget that failed.
 */
export function ForgetAutomationDialog({
  id,
  name,
  focusAfterForget,
}: ForgetAutomationDialogProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const forgetFocus = useFocusAfterRevoke(focusAfterForget);
  const forget = useMutation({
    ...deleteHealthAutoExportAutomationMutation(),
    onSuccess: async () => {
      forgetFocus.revoked();
      await queryClient.invalidateQueries({
        queryKey: listHealthAutoExportAutomationsQueryKey(),
      });
      setOpen(false);
    },
  });

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          forget.reset();
        }
      }}
    >
      <AlertDialogTrigger asChild>
        <Button
          variant="outline"
          size="lg"
          className="min-h-11"
          aria-label={t("healthAutoExport.forget.label", { name })}
        >
          {t("healthAutoExport.forget.action")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent onCloseAutoFocus={forgetFocus.onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words">
            {t("healthAutoExport.forget.title", { name })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("healthAutoExport.forget.description")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {forget.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(forget.error, i18n)}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel size="lg" className="min-h-11">
            {t("healthAutoExport.forget.cancel")}
          </AlertDialogCancel>
          <Button
            variant="destructive"
            size="lg"
            className="min-h-11"
            disabled={forget.isPending}
            onClick={() => {
              forget.mutate({ path: { id } });
            }}
          >
            {t("healthAutoExport.forget.confirm")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
