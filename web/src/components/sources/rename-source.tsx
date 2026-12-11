import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type { Source } from "@/api/generated";
import { updateSourceMutation } from "@/api/generated/@tanstack/react-query.gen";
import { useAppForm } from "@/components/form/app-form";
import { replaceListedSource } from "@/components/sources/listed-sources";
import { Button } from "@/components/ui/button";
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** The longest display name of a source, in characters. */
const maxNameLength = 64;

interface RenameSourceProps {
  source: Source;
  /** Closes the dialog, once the source is renamed. */
  onDone: () => void;
}

/**
 * The renaming of `source`, which asks for its new display name, without
 * the spaces around it, of 1 to 64 characters. Once the API renamed it, the
 * row shows the source as the API answered it, and the dialog closes. Until
 * then, the dialog stays open, with the error of a renaming that failed.
 */
export function RenameSource({ source, onDone }: RenameSourceProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const rename = useMutation({
    ...updateSourceMutation(),
    onSuccess: (renamed) => {
      replaceListedSource(queryClient, renamed);
      onDone();
    },
  });
  const form = useAppForm({
    defaultValues: { name: source.displayName },
    onSubmit: ({ value }) => {
      rename.mutate({
        path: { id: source.id },
        body: { displayName: value.name.trim() },
      });
    },
  });
  const values = { name: source.displayName };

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
        <DialogTitle className="break-words">
          {t("sources.rename.title", values)}
        </DialogTitle>
        <DialogDescription>{t("sources.rename.description")}</DialogDescription>
      </DialogHeader>
      {rename.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(rename.error, i18n)}
        </p>
      )}
      <form.AppField
        name="name"
        validators={{
          onChange: ({ value }) => {
            const name = value.trim();
            if (name === "") {
              return t("sources.rename.nameRequired");
            }
            // The server counts characters, not UTF-16 code units.
            return Array.from(name).length > maxNameLength
              ? t("sources.rename.nameTooLong", { max: maxNameLength })
              : undefined;
          },
        }}
      >
        {(field) => (
          <field.TextField
            label={t("sources.rename.name")}
            autoComplete="off"
          />
        )}
      </form.AppField>
      <DialogFooter>
        <DialogClose asChild>
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="min-h-11"
          >
            {t("sources.actions.cancel")}
          </Button>
        </DialogClose>
        <Button
          type="submit"
          size="lg"
          className="min-h-11"
          disabled={rename.isPending}
        >
          {t("sources.rename.submit")}
        </Button>
      </DialogFooter>
    </form>
  );
}
