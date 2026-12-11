import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import {
  type DeletionPreview,
  previewDataDeletion,
  type Source,
} from "@/api/generated";
import {
  deleteDataMutation,
  listSourcesQueryKey,
} from "@/api/generated/@tanstack/react-query.gen";
import { Choice } from "@/components/form/choice";
import { Button } from "@/components/ui/button";
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { samplesText, workoutsText } from "@/components/sources/labels";
import { formatDate } from "@/i18n/format";

interface DeleteSourceDataProps {
  source: Source;
  /** The timezone of the user, in which the years of the period are. */
  timeZone: string | null;
  /**
   * Closes the dialog, once the deletion is queued: `removesData` tells
   * whether it removes records, or only blocks the source.
   */
  onDone: (removesData: boolean) => void;
}

/**
 * The deletion of every record of `source`, all types and all time, which
 * states what it removes from a preview of the API, with "Block from future
 * imports" checked. A source without records leaves only the block rule to
 * create, and nothing to send while the option is unchecked. Once the API
 * queued the deletion, the page fetches the sources again and the dialog
 * closes. Until then, the dialog stays open, with the error of a preview or
 * a deletion that failed.
 */
export function DeleteSourceData({
  source,
  timeZone,
  onDone,
}: DeleteSourceDataProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [block, setBlock] = useState(true);
  const scope = { sourceId: source.id };
  // The preview is a POST, of which the API client generates only a
  // mutation: a query of its own fetches it when the dialog opens.
  const preview = useQuery({
    queryKey: ["previewDataDeletion", scope],
    queryFn: async ({ signal }) => {
      const { data } = await previewDataDeletion({
        body: scope,
        signal,
        throwOnError: true,
      });
      return data;
    },
    // Each opening counts the data again.
    gcTime: 0,
  });
  const hasRecords =
    preview.data !== undefined &&
    preview.data.samples + preview.data.workouts > 0;
  const deletion = useMutation({
    ...deleteDataMutation(),
    onSuccess: async () => {
      onDone(hasRecords);
      await queryClient.invalidateQueries({ queryKey: listSourcesQueryKey() });
    },
  });

  const canDelete =
    preview.isSuccess && (hasRecords || block) && !deletion.isPending;

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        // Enter in the form submits it, whatever its button.
        if (!canDelete) {
          return;
        }
        deletion.mutate({ body: { ...scope, block } });
      }}
    >
      <DialogHeader>
        <DialogTitle className="break-words">
          {t("sources.delete.title", { name: source.displayName })}
        </DialogTitle>
        <DialogDescription className="break-words">
          {preview.data === undefined
            ? !preview.isError &&
              t("sources.delete.counting", { name: source.displayName })
            : hasRecords
              ? deletionSummary(
                  t,
                  preview.data,
                  source,
                  i18n.language,
                  timeZone,
                )
              : t("sources.delete.noData", { name: source.displayName })}
        </DialogDescription>
      </DialogHeader>
      {hasRecords && <p>{t("sources.delete.irreversible")}</p>}
      {preview.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(preview.error, i18n)}
        </p>
      )}
      {deletion.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(deletion.error, i18n)}
        </p>
      )}
      <Choice
        type="checkbox"
        name="block"
        label={t("sources.delete.block")}
        description={t("sources.delete.blockDescription")}
        checked={block}
        onChange={setBlock}
      />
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
          variant="destructive"
          size="lg"
          className="min-h-11"
          disabled={!canDelete}
        >
          {t("sources.delete.submit")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * What deleting the data of `source` removes, from its preview: its counts,
 * with their plural, and the years of its period in `timeZone`, one year
 * showing once.
 */
function deletionSummary(
  t: TFunction,
  preview: DeletionPreview,
  source: Source,
  lng: string,
  timeZone: string | null,
) {
  const samples = samplesText(t, preview.samples, lng);
  const workouts = workoutsText(t, preview.workouts, lng);
  const data =
    preview.samples === 0
      ? workouts
      : preview.workouts === 0
        ? samples
        : t("sources.delete.samplesAndWorkouts", { samples, workouts });
  const name = source.displayName;
  if (preview.period === undefined) {
    return t("sources.delete.summary", { data, name });
  }
  const year = (iso: string) =>
    formatDate(new Date(iso), lng, {
      year: "numeric",
      timeZone: timeZone ?? undefined,
    });
  const from = year(preview.period.start);
  const to = year(preview.period.end);
  return from === to
    ? t("sources.delete.summaryInYear", { data, name, year: from })
    : t("sources.delete.summaryBetweenYears", { data, name, from, to });
}
