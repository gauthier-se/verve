import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import {
  type AdminUser,
  setUserRole,
  setUserStatus,
  type SetUserStatusInputBody,
} from "@/api/generated";
import { replaceListedUser } from "@/components/admin/listed-users";
import {
  AlertDialogCancel,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { leaveSession } from "@/lib/session";

/** What an admin changes of an account: its role or its status. */
export type ChangeKind = "role" | "status";

/** The change of an account that its confirmation asks for. */
type Change =
  | { kind: "role"; role: AdminUser["role"] }
  | { kind: "status"; status: SetUserStatusInputBody["status"] };

/**
 * The change of `kind` that the menu of `user` offers: the other role, or
 * the other status of an account that is not being deleted.
 */
function changeOf(kind: ChangeKind, user: AdminUser): Change {
  return kind === "role"
    ? { kind, role: user.role === "admin" ? "member" : "admin" }
    : { kind, status: user.status === "active" ? "disabled" : "active" };
}

/** Whether `change` disables the account, which locks its user out. */
function disables(change: Change) {
  return change.kind === "status" && change.status === "disabled";
}

/** The name of the change of `kind` that the menu of `user` offers. */
export function changeLabel(t: TFunction, kind: ChangeKind, user: AdminUser) {
  return changeTexts(t, changeOf(kind, user), user.username, false).action;
}

interface ChangeUserProps {
  user: AdminUser;
  kind: ChangeKind;
  /** Whether `user` is the admin of the session. */
  current: boolean;
  /** Closes the confirmation, once the change succeeded. */
  onDone: () => void;
}

/**
 * The confirmation of a change of the role or the status of `user`, which
 * says what it does to their sessions and tokens. The change is the one that
 * the menu offered when the confirmation opened, so that its texts stay while
 * it closes. Once it succeeded, the row shows the user as the API answered
 * it, and the confirmation closes. A change of the admin of the session
 * revoked their sessions, so the app leaves the session for the login page.
 * Until then, the confirmation stays open, with the error of a change that
 * failed.
 */
export function ChangeUser({ user, kind, current, onDone }: ChangeUserProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const router = useRouter();
  const [change] = useState(() => changeOf(kind, user));
  const mutation = useMutation({
    mutationFn: async () => {
      const path = { id: user.id };
      const { data } =
        change.kind === "role"
          ? await setUserRole({
              path,
              body: { role: change.role },
              throwOnError: true,
            })
          : await setUserStatus({
              path,
              body: { status: change.status },
              throwOnError: true,
            });
      return data;
    },
    onSuccess: async (changed) => {
      if (current) {
        await leaveSession(router);
        return;
      }
      replaceListedUser(queryClient, changed);
      onDone();
    },
  });
  const texts = changeTexts(t, change, user.username, current);

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle className="break-words">
          {texts.title}
        </AlertDialogTitle>
        <AlertDialogDescription>{texts.description}</AlertDialogDescription>
      </AlertDialogHeader>
      {mutation.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(mutation.error, i18n)}
        </p>
      )}
      <AlertDialogFooter>
        <AlertDialogCancel size="lg" className="min-h-11">
          {t("users.actions.cancel")}
        </AlertDialogCancel>
        <Button
          variant={disables(change) ? "destructive" : "default"}
          size="lg"
          className="min-h-11"
          disabled={mutation.isPending}
          onClick={() => {
            mutation.mutate();
          }}
        >
          {texts.action}
        </Button>
      </AlertDialogFooter>
    </>
  );
}

/**
 * The name of `change`, and the title and description of its confirmation,
 * for the account of `username`, or of the admin of the session when
 * `current`. An admin cannot promote or enable their own account.
 */
function changeTexts(
  t: TFunction,
  change: Change,
  username: string,
  current: boolean,
) {
  const values = { username };
  if (change.kind === "role" && change.role === "admin") {
    return {
      action: t("users.actions.promote.action"),
      title: t("users.actions.promote.title", values),
      description: t("users.actions.promote.description", values),
    };
  }
  if (change.kind === "role") {
    return {
      action: t("users.actions.demote.action"),
      title: current
        ? t("users.actions.demote.selfTitle")
        : t("users.actions.demote.title", values),
      description: current
        ? t("users.actions.demote.selfDescription")
        : t("users.actions.demote.description", values),
    };
  }
  if (disables(change)) {
    return {
      action: t("users.actions.disable.action"),
      title: current
        ? t("users.actions.disable.selfTitle")
        : t("users.actions.disable.title", values),
      description: current
        ? t("users.actions.disable.selfDescription")
        : t("users.actions.disable.description", values),
    };
  }
  return {
    action: t("users.actions.enable.action"),
    title: t("users.actions.enable.title", values),
    description: t("users.actions.enable.description", values),
  };
}
