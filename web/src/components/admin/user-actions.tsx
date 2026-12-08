import { EllipsisIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { AdminUser } from "@/api/generated";
import {
  ChangeUser,
  changeLabel,
  type ChangeKind,
} from "@/components/admin/change-user";
import { CreateResetLink } from "@/components/admin/create-reset-link";
import { DeleteUser } from "@/components/admin/delete-user";
import { AlertDialog, AlertDialogContent } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** The dialog that an action of the menu opens. */
type ActionDialog = ChangeKind | "reset" | "delete";

interface UserActionsProps {
  user: AdminUser;
  /** Whether `user` is the admin of the session. */
  current: boolean;
}

/**
 * The menu of the actions on the account of `user`, each behind a dialog:
 * change its role or its status, create a password reset link, delete it. An
 * account being deleted offers only the deletion, which queues its job
 * again. Closing a dialog gives the focus back to the button of the menu.
 */
export function UserActions({ user, current }: UserActionsProps) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<ActionDialog | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = t("users.actions.label", { username: user.username });
  const deleting = user.status === "deleting";

  const close = () => {
    setDialog(null);
  };
  const closeOnDismiss = (open: boolean) => {
    if (!open) {
      close();
    }
  };
  const focusTrigger = (event: Event) => {
    event.preventDefault();
    trigger.current?.focus();
  };
  const changeDialog = (kind: ChangeKind) => (
    <AlertDialog open={dialog === kind} onOpenChange={closeOnDismiss}>
      <AlertDialogContent onCloseAutoFocus={focusTrigger}>
        <ChangeUser user={user} kind={kind} current={current} onDone={close} />
      </AlertDialogContent>
    </AlertDialog>
  );

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            variant="ghost"
            size="icon-lg"
            className="size-11"
            aria-label={label}
          >
            <EllipsisIcon aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-56">
          {!deleting && (
            <>
              <DropdownMenuItem
                className="min-h-11"
                onSelect={() => {
                  setDialog("role");
                }}
              >
                {changeLabel(t, "role", user)}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="min-h-11"
                onSelect={() => {
                  setDialog("status");
                }}
              >
                {changeLabel(t, "status", user)}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="min-h-11"
                onSelect={() => {
                  setDialog("reset");
                }}
              >
                {t("users.actions.reset.action")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem
            variant="destructive"
            className="min-h-11"
            onSelect={() => {
              setDialog("delete");
            }}
          >
            {t("users.actions.delete.action")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {changeDialog("role")}
      {changeDialog("status")}
      <Dialog open={dialog === "reset"} onOpenChange={closeOnDismiss}>
        <DialogContent
          className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-md"
          onCloseAutoFocus={focusTrigger}
        >
          <CreateResetLink user={user} onDone={close} />
        </DialogContent>
      </Dialog>
      <AlertDialog open={dialog === "delete"} onOpenChange={closeOnDismiss}>
        <AlertDialogContent onCloseAutoFocus={focusTrigger}>
          <DeleteUser user={user} current={current} onDone={close} />
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
