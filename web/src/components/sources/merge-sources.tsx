import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type { Source } from "@/api/generated";
import {
  listSourcesQueryKey,
  mergeSourcesMutation,
} from "@/api/generated/@tanstack/react-query.gen";
import { Choice } from "@/components/form/choice";
import { kindLabel } from "@/components/sources/labels";
import { Button } from "@/components/ui/button";
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatList, formatNumber } from "@/i18n/format";

interface MergeSourcesProps {
  /** The sources to merge, two or more, in the order of the table. */
  sources: Source[];
  /** Closes the dialog, once the merge is set. */
  onDone: () => void;
}

/**
 * The merge of `sources`, which asks the target among them, none chosen at
 * first, then names the target and the sources merged into it. Once the API
 * set the merge, the page fetches the sources again and the dialog closes.
 * Until then, the dialog stays open, with the error of a merge that failed.
 */
export function MergeSources({ sources, onDone }: MergeSourcesProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const queryClient = useQueryClient();
  const [targetId, setTargetId] = useState<number | null>(null);
  const merge = useMutation({
    ...mergeSourcesMutation(),
    onSuccess: async () => {
      onDone();
      await queryClient.invalidateQueries({ queryKey: listSourcesQueryKey() });
    },
  });

  const target = sources.find(({ id }) => id === targetId);
  const merged = sources.filter(({ id }) => id !== targetId);

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        // Enter in the form submits it, whatever its button.
        if (target === undefined) {
          return;
        }
        merge.mutate({
          body: {
            targetId: target.id,
            sourceIds: merged.map(({ id }) => id),
          },
        });
      }}
    >
      <DialogHeader>
        <DialogTitle>{t("sources.merge.title")}</DialogTitle>
        <DialogDescription>{t("sources.merge.description")}</DialogDescription>
      </DialogHeader>
      {merge.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(merge.error, i18n)}
        </p>
      )}
      <fieldset role="radiogroup" className="flex min-w-0 flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">
          {t("sources.merge.target")}
        </legend>
        {sources.map((source) => (
          <Choice
            key={source.id}
            type="radio"
            name="target"
            label={source.displayName}
            description={t("sources.merge.details", {
              kind: kindLabel(t, source.kind),
              samples: t("sources.counts.samples", {
                count: source.sampleCount,
                samples: formatNumber(source.sampleCount, lng),
              }),
            })}
            checked={source.id === targetId}
            onChange={() => {
              setTargetId(source.id);
            }}
          />
        ))}
      </fieldset>
      {target !== undefined && (
        <p className="break-words">
          {t("sources.merge.summary", {
            count: merged.length,
            sources: formatList(
              merged.map(({ displayName }) => displayName),
              lng,
            ),
            target: target.displayName,
          })}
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
            {t("sources.actions.cancel")}
          </Button>
        </DialogClose>
        <Button
          type="submit"
          size="lg"
          className="min-h-11"
          disabled={target === undefined || merge.isPending}
        >
          {t("sources.merge.submit")}
        </Button>
      </DialogFooter>
    </form>
  );
}
