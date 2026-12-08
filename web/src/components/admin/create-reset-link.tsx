import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type { AdminUser } from "@/api/generated";
import { createPasswordResetLinkMutation } from "@/api/generated/@tanstack/react-query.gen";
import { CopyField } from "@/components/copy-field";
import { Button } from "@/components/ui/button";
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface CreateResetLinkProps {
  user: AdminUser;
  /** Closes the dialog, once the admin is done with the link. */
  onDone: () => void;
}

/**
 * The content of the dialog of a password reset link for `user`, which
 * unmounts when the dialog closes. It says what the link does, creates it
 * once the admin confirms, then shows it once. The link lives only in the
 * result of its mutation, which is never cached once nothing observes it, so
 * the link leaves memory with the dialog. Until then, the dialog stays open
 * with the error of a creation that failed.
 */
export function CreateResetLink({ user, onDone }: CreateResetLinkProps) {
  const { t, i18n } = useTranslation();
  const create = useMutation({
    ...createPasswordResetLinkMutation(),
    gcTime: 0,
  });
  const values = { username: user.username };

  if (create.data) {
    return (
      <CreatedResetLink
        username={user.username}
        link={create.data.link}
        onDone={onDone}
      />
    );
  }

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle className="break-words">
          {t("users.actions.reset.title", values)}
        </DialogTitle>
        <DialogDescription>
          {t("users.actions.reset.description", values)}
        </DialogDescription>
      </DialogHeader>
      {create.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(create.error, i18n)}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="min-h-11"
          >
            {t("users.actions.cancel")}
          </Button>
        </DialogClose>
        <Button
          size="lg"
          className="min-h-11"
          disabled={create.isPending}
          onClick={() => {
            create.mutate({ path: { id: user.id } });
          }}
        >
          {t("users.actions.reset.create")}
        </Button>
      </DialogFooter>
    </div>
  );
}

interface CreatedResetLinkProps {
  username: string;
  link: string;
  onDone: () => void;
}

/**
 * The reset link just created, shown once. A link given as a path, when the
 * server has no public URL, gets the origin of the page.
 */
function CreatedResetLink({ username, link, onDone }: CreatedResetLinkProps) {
  const { t } = useTranslation();

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{t("users.actions.resetCreated.title")}</DialogTitle>
        <DialogDescription>
          {t("users.actions.resetCreated.description", { username })}
        </DialogDescription>
      </DialogHeader>
      <CopyField
        label={t("users.actions.resetCreated.link")}
        value={new URL(link, window.location.origin).href}
        copyLabel={t("users.actions.resetCreated.copy")}
        autoFocus
      />
      <DialogFooter>
        <Button size="lg" className="min-h-11" onClick={onDone}>
          {t("users.actions.resetCreated.done")}
        </Button>
      </DialogFooter>
    </div>
  );
}
