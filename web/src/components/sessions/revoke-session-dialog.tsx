import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { type RefObject, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type { Session } from "@/api/generated";
import {
  listSessionsQueryKey,
  revokeSessionMutation,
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
import { leaveSession } from "@/lib/session";

interface RevokeSessionDialogProps {
  session: Session;
  /**
   * Takes the focus once the session is revoked: its row leaves the page,
   * with the revoke action that had it.
   */
  focusAfterRevoke: RefObject<HTMLElement | null>;
}

/**
 * The revoke action of a session, behind a confirmation. Revoking another
 * session closes the confirmation once the list of sessions is fresh, and
 * moves the focus to `focusAfterRevoke`, since the row leaves the page.
 * Revoking the current session ended it on the server, so the app leaves the
 * session for the login page, as the logout does. Until then, the
 * confirmation stays open, with the error of a revocation that failed.
 */
export function RevokeSessionDialog({
  session,
  focusAfterRevoke,
}: RevokeSessionDialogProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const revoked = useRef(false);
  const revoke = useMutation({
    ...revokeSessionMutation(),
    onSuccess: async () => {
      if (session.current) {
        await leaveSession(router);
        return;
      }
      revoked.current = true;
      await queryClient.invalidateQueries({ queryKey: listSessionsQueryKey() });
      setOpen(false);
    },
  });

  const texts = revokeTexts(t, session);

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
        <Button
          variant="outline"
          size="lg"
          className="min-h-11"
          aria-label={texts.label}
        >
          {t("sessions.revoke.action")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          if (revoked.current) {
            event.preventDefault();
            focusAfterRevoke.current?.focus();
          }
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words">
            {texts.title}
          </AlertDialogTitle>
          <AlertDialogDescription>{texts.description}</AlertDialogDescription>
        </AlertDialogHeader>
        {revoke.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(revoke.error, i18n)}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel size="lg" className="min-h-11">
            {t("sessions.revoke.cancel")}
          </AlertDialogCancel>
          <Button
            variant="destructive"
            size="lg"
            className="min-h-11"
            disabled={revoke.isPending}
            onClick={() => {
              revoke.mutate({ path: { id: session.id } });
            }}
          >
            {t("sessions.revoke.confirm")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * The name of the revoke action of `session`, and the title and description
 * of its confirmation: the current session, or another one named after its
 * browser and device.
 */
function revokeTexts(t: TFunction, session: Session) {
  if (session.current) {
    return {
      label: t("sessions.revoke.currentLabel"),
      title: t("sessions.revoke.currentTitle"),
      description: t("sessions.revoke.currentDescription"),
    };
  }
  const names = {
    browser: session.browser ?? t("sessions.revoke.unknownBrowser"),
    device: session.device ?? t("sessions.revoke.unknownDevice"),
  };
  return {
    label: t("sessions.revoke.label", names),
    title: t("sessions.revoke.title", names),
    description: t("sessions.revoke.description"),
  };
}
