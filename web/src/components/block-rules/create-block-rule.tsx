import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import {
  type DataDeletionBody,
  type DeletionPreview,
  type Metric,
  previewDataDeletion,
} from "@/api/generated";
import {
  createBlockRuleMutation,
  listSourcesOptions,
} from "@/api/generated/@tanstack/react-query.gen";
import { prependListedRule } from "@/components/block-rules/listed-rules";
import { Choice } from "@/components/form/choice";
import { namedTypes } from "@/components/priorities/metric-types";
import { sortByDisplayName } from "@/components/sources/listed-sources";
import { samplesText, workoutsText } from "@/components/sources/labels";
import { Button } from "@/components/ui/button";
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { formatDate } from "@/i18n/format";
import { nextDay, startOfDay, toRfc3339 } from "@/lib/days";

interface CreateBlockRuleProps {
  /** The metric types of `GET /api/v1/metrics`, which the rule can target. */
  metrics: Metric[];
  /** The timezone of the user, in which the days of the range are. */
  timeZone: string;
  /** Closes the dialog, once the API created the rule. */
  onDone: () => void;
}

/**
 * The size of the fields: as wide as the dialog, touch targets, and in a font
 * large enough that phones do not zoom on focus.
 */
const selectClassName =
  "w-full min-w-0 [&>select]:h-11 [&>select]:text-base md:[&>select]:text-sm";

/**
 * The creation of a rule: a source, a type of data or both, an optional
 * first and last day in `timeZone`, and whether to delete the existing data
 * too, which states what that deletes from a preview of the API. The rule
 * cannot be confirmed without a source or a type, or with a last day before
 * the first. Once the API created it, the page lists it first and the
 * dialog closes. Until then, the dialog stays open, with the error of a
 * preview or a creation that failed.
 */
export function CreateBlockRule({
  metrics,
  timeZone,
  onDone,
}: CreateBlockRuleProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const queryClient = useQueryClient();
  const sourceId = useId();
  const typeId = useId();
  const firstDayId = useId();
  const lastDayId = useId();
  const periodErrorId = useId();
  const scopeHintId = useId();
  const [source, setSource] = useState("");
  const [type, setType] = useState("");
  const [firstDay, setFirstDay] = useState("");
  const [lastDay, setLastDay] = useState("");
  const [deleteExisting, setDeleteExisting] = useState(false);

  const sources = useQuery(listSourcesOptions());
  const sortedSources = useMemo(
    () => sortByDisplayName(sources.data?.items ?? [], lng),
    [sources.data, lng],
  );
  const types = useMemo(() => namedTypes(metrics, i18n), [metrics, i18n]);

  const hasScope = source !== "" || type !== "";
  const periodInvalid = firstDay !== "" && lastDay !== "" && lastDay < firstDay;
  const scope: DataDeletionBody = {
    ...(source !== "" && { sourceId: Number(source) }),
    ...(type !== "" && { type }),
    ...(firstDay !== "" && {
      from: toRfc3339(startOfDay(firstDay, timeZone)),
    }),
    ...(lastDay !== "" && {
      to: toRfc3339(startOfDay(nextDay(lastDay), timeZone)),
    }),
  };
  // The preview is a POST, of which the API client generates only a
  // mutation: a query of its own fetches it for each scope.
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
    enabled: hasScope && !periodInvalid,
    // Each opening counts the data again.
    gcTime: 0,
  });
  const creation = useMutation({
    ...createBlockRuleMutation(),
    onSuccess: (rule) => {
      prependListedRule(queryClient, rule);
      onDone();
    },
  });

  const canCreate = hasScope && !periodInvalid && !creation.isPending;
  let existingData: string;
  if (!hasScope) {
    existingData = t("blockRules.create.chooseScope");
  } else if (periodInvalid) {
    existingData = t("blockRules.create.periodToCount");
  } else if (preview.data !== undefined) {
    existingData = existingDataText(t, preview.data, lng, timeZone);
  } else if (preview.isError) {
    existingData = t("blockRules.create.countFailed");
  } else {
    existingData = t("blockRules.create.counting");
  }

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        // Enter in the form submits it, whatever its button.
        if (!canCreate) {
          return;
        }
        creation.mutate({ body: { ...scope, deleteExisting } });
      }}
    >
      <DialogHeader>
        <DialogTitle>{t("blockRules.create.title")}</DialogTitle>
        <DialogDescription>
          {t("blockRules.create.description")}
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-w-0 flex-col gap-2">
        <Label htmlFor={sourceId}>{t("blockRules.create.source")}</Label>
        <NativeSelect
          id={sourceId}
          className={selectClassName}
          value={source}
          onChange={(event) => {
            setSource(event.target.value);
          }}
        >
          <NativeSelectOption value="">
            {t("blockRules.create.anySource")}
          </NativeSelectOption>
          {sortedSources.map(({ id, displayName }) => (
            <NativeSelectOption key={id} value={String(id)}>
              {displayName}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <Label htmlFor={typeId}>{t("blockRules.create.type")}</Label>
        <NativeSelect
          id={typeId}
          className={selectClassName}
          value={type}
          onChange={(event) => {
            setType(event.target.value);
          }}
        >
          <NativeSelectOption value="">
            {t("blockRules.create.anyType")}
          </NativeSelectOption>
          {types.map(({ metric, name }) => (
            <NativeSelectOption key={metric.key} value={metric.key}>
              {name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <Label htmlFor={firstDayId}>{t("blockRules.create.firstDay")}</Label>
          <Input
            id={firstDayId}
            type="date"
            value={firstDay}
            {...(lastDay !== "" && { max: lastDay })}
            onChange={(event) => {
              setFirstDay(event.target.value);
            }}
            className="h-11"
          />
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <Label htmlFor={lastDayId}>{t("blockRules.create.lastDay")}</Label>
          <Input
            id={lastDayId}
            type="date"
            value={lastDay}
            {...(firstDay !== "" && { min: firstDay })}
            aria-invalid={periodInvalid}
            aria-describedby={periodInvalid ? periodErrorId : undefined}
            onChange={(event) => {
              setLastDay(event.target.value);
            }}
            className="h-11"
          />
        </div>
        {periodInvalid && (
          <p
            id={periodErrorId}
            className="text-sm text-destructive sm:col-span-2"
          >
            {t("blockRules.create.lastDayBeforeFirst")}
          </p>
        )}
      </div>
      <Choice
        type="checkbox"
        name="deleteExisting"
        label={t("blockRules.create.deleteExisting")}
        description={existingData}
        checked={deleteExisting}
        onChange={setDeleteExisting}
      />
      {sources.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(sources.error, i18n)}
        </p>
      )}
      {preview.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(preview.error, i18n)}
        </p>
      )}
      {creation.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(creation.error, i18n)}
        </p>
      )}
      {!hasScope && (
        <p id={scopeHintId} className="text-sm text-muted-foreground">
          {t("blockRules.create.scopeRequired")}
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
            {t("blockRules.create.cancel")}
          </Button>
        </DialogClose>
        <Button
          type="submit"
          size="lg"
          className="min-h-11"
          disabled={!canCreate}
          aria-describedby={hasScope ? undefined : scopeHintId}
        >
          {t("blockRules.create.submit")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * What deleting the existing data of the scope removes, from its preview:
 * its counts, with their plural, and the years of its period in `timeZone`,
 * one year showing once.
 */
function existingDataText(
  t: TFunction,
  preview: DeletionPreview,
  lng: string,
  timeZone: string,
) {
  if (preview.samples + preview.workouts === 0) {
    return t("blockRules.create.noData");
  }
  const samples = samplesText(t, preview.samples, lng);
  const workouts = workoutsText(t, preview.workouts, lng);
  const data =
    preview.samples === 0
      ? workouts
      : preview.workouts === 0
        ? samples
        : t("blockRules.create.samplesAndWorkouts", { samples, workouts });
  if (preview.period === undefined) {
    return t("blockRules.create.deletes", { data });
  }
  const year = (iso: string) =>
    formatDate(new Date(iso), lng, { year: "numeric", timeZone });
  const from = year(preview.period.start);
  const to = year(preview.period.end);
  return from === to
    ? t("blockRules.create.deletesInYear", { data, year: from })
    : t("blockRules.create.deletesBetweenYears", { data, from, to });
}
