import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type RefObject, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import { deleteBlockRuleMutation } from "@/api/generated/@tanstack/react-query.gen";
import { removeListedRule } from "@/components/block-rules/listed-rules";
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

interface RemoveBlockRuleProps {
  /** The id of the rule. */
  id: number;
  /** What the rule matches, in one line. */
  name: string;
  /**
   * Takes the focus once the rule is removed: its row leaves the page, with
   * the remove action that had it.
   */
  focusAfterRemoval: RefObject<HTMLElement | null>;
}

/**
 * The remove action of a rule, behind a confirmation that explains that no
 * data comes back. Once the API removed the rule, the page no longer lists
 * it and the focus moves to `focusAfterRemoval`. Until then, the
 * confirmation stays open, with the error of a removal that failed.
 */
export function RemoveBlockRule({
  id,
  name,
  focusAfterRemoval,
}: RemoveBlockRuleProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const removalFocus = useFocusAfterRevoke(focusAfterRemoval);
  const removal = useMutation({
    ...deleteBlockRuleMutation(),
    onSuccess: () => {
      removalFocus.revoked();
      setOpen(false);
      removeListedRule(queryClient, id);
    },
  });

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          removal.reset();
        }
      }}
    >
      <AlertDialogTrigger asChild>
        <Button
          variant="outline"
          size="lg"
          className="min-h-11"
          aria-label={t("blockRules.remove.label", { name })}
        >
          {t("blockRules.remove.action")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent onCloseAutoFocus={removalFocus.onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words">
            {t("blockRules.remove.title", { name })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("blockRules.remove.description")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {removal.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(removal.error, i18n)}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel size="lg" className="min-h-11">
            {t("blockRules.remove.cancel")}
          </AlertDialogCancel>
          <Button
            variant="destructive"
            size="lg"
            className="min-h-11"
            disabled={removal.isPending}
            onClick={() => {
              removal.mutate({ path: { id } });
            }}
          >
            {t("blockRules.remove.confirm")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
