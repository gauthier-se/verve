import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage, hasProblemCode } from "@/api/errors";
import type { CreateInvitationInputBody, Invitation } from "@/api/generated";
import { createInvitationMutation } from "@/api/generated/@tanstack/react-query.gen";
import { roleLabel } from "@/components/account/labels";
import { CopyField } from "@/components/copy-field";
import { useAppForm } from "@/components/form/app-form";
import { Choice } from "@/components/form/choice";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

type Role = CreateInvitationInputBody["role"];

interface InviteValues {
  username: string;
  /** The email of the invitee, left out of the invitation when empty. */
  email: string;
  role: Role;
}

const defaultValues: InviteValues = {
  username: "",
  email: "",
  role: "member",
};

/** The codes of the API that concern the value of a field of the dialog. */
const fieldCodes = {
  username: ["username_taken", "username_invalid"],
  email: ["email_taken", "email_invalid"],
} as const;

type FieldName = keyof typeof fieldCodes;

/** The field of the dialog that an error of the API is about, if any. */
function fieldOf(error: unknown): FieldName | undefined {
  return (Object.keys(fieldCodes) as FieldName[]).find((name) =>
    fieldCodes[name].some((code) => hasProblemCode(error, code)),
  );
}

/**
 * The button that opens the invitation of a user, and its dialog. The dialog
 * asks for a username, an optional email and a role, then shows the link of
 * the invitation once.
 */
export function InviteUserDialog() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="lg" className="min-h-11 px-4">
          {t("users.invite.open")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-md">
        <InviteUser
          onDone={() => {
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

/**
 * The content of the dialog, which unmounts when the dialog closes. The link
 * lives only in the result of its mutation, which is never cached once
 * nothing observes it, so the link leaves memory with the dialog. The list of
 * users does not change: the account exists once the invitation is accepted.
 */
function InviteUser({ onDone }: { onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const create = useMutation({ ...createInvitationMutation(), gcTime: 0 });
  const form = useAppForm({
    defaultValues,
    onSubmit: ({ value }) => {
      const email = value.email.trim();
      create.mutate({
        body: {
          username: value.username.trim(),
          ...(email !== "" && { email }),
          role: value.role,
        },
      });
    },
  });

  if (create.data) {
    return <CreatedInvitation invitation={create.data} onDone={onDone} />;
  }

  const errorField = fieldOf(create.error);
  /**
   * The message of the API about the field `name`, while the field still
   * holds the value that the API answered about.
   */
  const apiError = (name: FieldName, value: string) =>
    errorField === name && create.variables?.body[name] === value.trim()
      ? errorMessage(create.error, i18n)
      : undefined;

  const roleChoices: { role: Role; label: string; description: string }[] = [
    {
      role: "member",
      label: roleLabel(t, "member"),
      description: t("users.invite.memberDescription"),
    },
    {
      role: "admin",
      label: roleLabel(t, "admin"),
      description: t("users.invite.adminDescription"),
    },
  ];

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader>
        <DialogTitle>{t("users.invite.title")}</DialogTitle>
        <DialogDescription>{t("users.invite.description")}</DialogDescription>
      </DialogHeader>
      {create.isError && errorField === undefined && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(create.error, i18n)}
        </p>
      )}
      <form.AppField
        name="username"
        validators={{
          onChange: ({ value }) =>
            value.trim() === ""
              ? t("users.invite.usernameRequired")
              : undefined,
        }}
      >
        {(field) => (
          <field.TextField
            label={t("users.invite.username")}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            error={apiError("username", field.state.value)}
          />
        )}
      </form.AppField>
      <form.AppField name="email">
        {(field) => (
          <field.TextField
            type="email"
            label={t("users.invite.email")}
            autoComplete="off"
            spellCheck={false}
            error={apiError("email", field.state.value)}
          />
        )}
      </form.AppField>
      <form.Field name="role">
        {(field) => (
          <fieldset role="radiogroup" className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">
              {t("users.invite.role")}
            </legend>
            {roleChoices.map(({ role, label, description }) => (
              <Choice
                key={role}
                type="radio"
                name={field.name}
                label={label}
                description={description}
                checked={field.state.value === role}
                onChange={() => {
                  field.handleChange(role);
                }}
              />
            ))}
          </fieldset>
        )}
      </form.Field>
      <DialogFooter>
        <DialogClose asChild>
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="min-h-11"
          >
            {t("users.invite.cancel")}
          </Button>
        </DialogClose>
        <Button
          type="submit"
          size="lg"
          className="min-h-11"
          disabled={create.isPending}
        >
          {t("users.invite.submit")}
        </Button>
      </DialogFooter>
    </form>
  );
}

interface CreatedInvitationProps {
  invitation: Invitation;
  onDone: () => void;
}

/**
 * The link of the invitation just created, shown once. A link given as a
 * path, when the server has no public URL, gets the origin of the page.
 */
function CreatedInvitation({ invitation, onDone }: CreatedInvitationProps) {
  const { t } = useTranslation();
  const link = new URL(invitation.link, window.location.origin).href;

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{t("users.invited.title")}</DialogTitle>
        <DialogDescription>
          {t("users.invited.description", { username: invitation.username })}
        </DialogDescription>
      </DialogHeader>
      <CopyField
        label={t("users.invited.link")}
        value={link}
        copyLabel={t("users.invited.copy")}
        autoFocus
      />
      <DialogFooter>
        <Button size="lg" className="min-h-11" onClick={onDone}>
          {t("users.invited.done")}
        </Button>
      </DialogFooter>
    </div>
  );
}
