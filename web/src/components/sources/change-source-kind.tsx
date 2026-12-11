import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type { Source } from "@/api/generated";
import { updateSourceMutation } from "@/api/generated/@tanstack/react-query.gen";
import {
  isSourceKind,
  kindLabel,
  type SourceKind,
  sourceKinds,
} from "@/components/sources/labels";
import { replaceListedSource } from "@/components/sources/listed-sources";
import { Button } from "@/components/ui/button";
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";

interface ChangeSourceKindProps {
  source: Source;
  /** Closes the dialog, once the kind is changed. */
  onDone: () => void;
}

/**
 * The change of the kind of `source` among every kind, its own selected,
 * which says that it recomputes the types of the source. It cannot send the
 * kind that the source has, which would keep a detected kind as set by the
 * user. Once the API changed it, the row shows the source as the API
 * answered it, and the dialog closes. Until then, the dialog stays open, with
 * the error of a change that failed.
 */
export function ChangeSourceKind({ source, onDone }: ChangeSourceKindProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const selectId = useId();
  const [kind, setKind] = useState<SourceKind>(source.kind);
  const change = useMutation({
    ...updateSourceMutation(),
    onSuccess: (changed) => {
      replaceListedSource(queryClient, changed);
      onDone();
    },
  });

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        // Enter in the form submits it, whatever its button.
        if (kind === source.kind) {
          return;
        }
        change.mutate({ path: { id: source.id }, body: { kind } });
      }}
    >
      <DialogHeader>
        <DialogTitle className="break-words">
          {t("sources.kind.title", { name: source.displayName })}
        </DialogTitle>
        <DialogDescription>{t("sources.kind.description")}</DialogDescription>
      </DialogHeader>
      {change.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(change.error, i18n)}
        </p>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor={selectId}>{t("sources.kind.label")}</Label>
        <NativeSelect
          id={selectId}
          className="w-full min-w-0 [&>select]:h-11 [&>select]:text-base md:[&>select]:text-sm"
          value={kind}
          onChange={(event) => {
            const { value } = event.target;
            if (isSourceKind(value)) {
              setKind(value);
            }
          }}
        >
          {sourceKinds.map((option) => (
            <NativeSelectOption key={option} value={option}>
              {kindLabel(t, option)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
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
          disabled={kind === source.kind || change.isPending}
        >
          {t("sources.kind.submit")}
        </Button>
      </DialogFooter>
    </form>
  );
}
