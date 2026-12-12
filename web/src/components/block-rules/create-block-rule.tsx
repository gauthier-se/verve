import { useSelector } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { type ReactNode, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type {
  DataDeletionBody,
  DeletionPreview,
  Metric,
} from "@/api/generated";
import {
  createBlockRuleMutation,
  listSourcesOptions,
} from "@/api/generated/@tanstack/react-query.gen";
import { prependListedRule } from "@/components/block-rules/listed-rules";
import {
  periodYears,
  previewDataText,
  useDeletionPreview,
} from "@/components/deletion/deletion-preview";
import { useAppForm } from "@/components/form/app-form";
import { Choice } from "@/components/form/choice";
import { namedTypes } from "@/components/priorities/metric-types";
import { sortByDisplayName } from "@/components/sources/listed-sources";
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
import { nextDay, startOfDay, toRfc3339 } from "@/lib/days";

interface CreateBlockRuleProps {
  /** The metric types of `GET /api/v1/metrics`, which the rule can target. */
  metrics: Metric[];
  /** The timezone of the user, in which the days of the range are. */
  timeZone: string;
  /** Closes the dialog, once the API created the rule. */
  onDone: () => void;
}

interface CreateRuleValues {
  /** The id of the source, empty for any source. */
  source: string;
  /** The key of the type, empty for any type. */
  type: string;
  /** The first day of the range, YYYY-MM-DD, empty when unbounded. */
  firstDay: string;
  /** The last day of the range, included, empty when unbounded. */
  lastDay: string;
  deleteExisting: boolean;
}

const defaultValues: CreateRuleValues = {
  source: "",
  type: "",
  firstDay: "",
  lastDay: "",
  deleteExisting: false,
};

/**
 * The size of the selects: as wide as the dialog, touch targets, and in a
 * font large enough that phones do not zoom on focus.
 */
const selectClassName =
  "w-full min-w-0 [&>select]:h-11 [&>select]:text-base md:[&>select]:text-sm";

/** Whether `values` name a source or a type, which a rule needs. */
function hasScope({ source, type }: CreateRuleValues) {
  return source !== "" || type !== "";
}

/** Whether the last day of `values` comes before their first. */
function endsBeforeStart({ firstDay, lastDay }: CreateRuleValues) {
  return firstDay !== "" && lastDay !== "" && lastDay < firstDay;
}

/**
 * The scope of `values`, whose range runs from the start of the first day
 * to the start of the day after the last, in `timeZone`.
 */
function ruleScope(
  { source, type, firstDay, lastDay }: CreateRuleValues,
  timeZone: string,
): DataDeletionBody {
  return {
    ...(source !== "" && { sourceId: Number(source) }),
    ...(type !== "" && { type }),
    ...(firstDay !== "" && {
      from: toRfc3339(startOfDay(firstDay, timeZone)),
    }),
    ...(lastDay !== "" && {
      to: toRfc3339(startOfDay(nextDay(lastDay), timeZone)),
    }),
  };
}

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
  const scopeHintId = useId();

  const sources = useQuery(listSourcesOptions());
  const sortedSources = useMemo(
    () => sortByDisplayName(sources.data?.items ?? [], lng),
    [sources.data, lng],
  );
  const types = useMemo(() => namedTypes(metrics, i18n), [metrics, i18n]);

  const creation = useMutation({
    ...createBlockRuleMutation(),
    onSuccess: (rule) => {
      prependListedRule(queryClient, rule);
      onDone();
    },
  });
  const form = useAppForm({
    defaultValues,
    onSubmit: ({ value }) => {
      // Enter in the form submits it, whatever its button.
      if (!hasScope(value) || creation.isPending) {
        return;
      }
      creation.mutate({
        body: {
          ...ruleScope(value, timeZone),
          deleteExisting: value.deleteExisting,
        },
      });
    },
  });
  const values = useSelector(form.store, (state) => state.values);
  const scoped = hasScope(values);
  const periodValid = !endsBeforeStart(values);
  const preview = useDeletionPreview(
    ruleScope(values, timeZone),
    scoped && periodValid,
  );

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
        <DialogTitle>{t("blockRules.create.title")}</DialogTitle>
        <DialogDescription>
          {t("blockRules.create.description")}
        </DialogDescription>
      </DialogHeader>
      <form.Field name="source">
        {(field) => (
          <SelectField
            label={t("blockRules.create.source")}
            value={field.state.value}
            onChange={field.handleChange}
          >
            <NativeSelectOption value="">
              {t("blockRules.create.anySource")}
            </NativeSelectOption>
            {sortedSources.map(({ id, displayName }) => (
              <NativeSelectOption key={id} value={String(id)}>
                {displayName}
              </NativeSelectOption>
            ))}
          </SelectField>
        )}
      </form.Field>
      <form.Field name="type">
        {(field) => (
          <SelectField
            label={t("blockRules.create.type")}
            value={field.state.value}
            onChange={field.handleChange}
          >
            <NativeSelectOption value="">
              {t("blockRules.create.anyType")}
            </NativeSelectOption>
            {types.map(({ metric, name }) => (
              <NativeSelectOption key={metric.key} value={metric.key}>
                {name}
              </NativeSelectOption>
            ))}
          </SelectField>
        )}
      </form.Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <form.AppField name="firstDay">
          {(field) => (
            <field.TextField
              label={t("blockRules.create.firstDay")}
              type="date"
              {...(values.lastDay !== "" && { max: values.lastDay })}
            />
          )}
        </form.AppField>
        <form.AppField
          name="lastDay"
          validators={{
            onChangeListenTo: ["firstDay"],
            onChange: ({ fieldApi }) =>
              endsBeforeStart(fieldApi.form.state.values)
                ? t("blockRules.create.lastDayBeforeFirst")
                : undefined,
          }}
        >
          {(field) => (
            <field.TextField
              label={t("blockRules.create.lastDay")}
              type="date"
              {...(values.firstDay !== "" && { min: values.firstDay })}
            />
          )}
        </form.AppField>
      </div>
      <form.Field name="deleteExisting">
        {(field) => (
          <Choice
            type="checkbox"
            name={field.name}
            label={t("blockRules.create.deleteExisting")}
            description={existingDataText(t, {
              scoped,
              periodValid,
              preview: preview.data,
              failed: preview.isError,
              lng,
              timeZone,
            })}
            checked={field.state.value}
            onChange={field.handleChange}
          />
        )}
      </form.Field>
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
      {!scoped && (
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
          disabled={!scoped || !periodValid || creation.isPending}
          aria-describedby={scoped ? undefined : scopeHintId}
        >
          {t("blockRules.create.submit")}
        </Button>
      </DialogFooter>
    </form>
  );
}

interface SelectFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** The options. */
  children: ReactNode;
}

/** A labelled select of the dialog, a touch target as wide as the dialog. */
function SelectField({ label, value, onChange, children }: SelectFieldProps) {
  const id = useId();

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect
        id={id}
        className={selectClassName}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {children}
      </NativeSelect>
    </div>
  );
}

interface ExistingData {
  /** Whether the rule names a source or a type. */
  scoped: boolean;
  /** Whether its last day, if any, comes after its first. */
  periodValid: boolean;
  /** The preview of its scope, once it loaded. */
  preview: DeletionPreview | undefined;
  /** Whether the preview failed. */
  failed: boolean;
  lng: string;
  /** The timezone of the user, in which the years of the period are. */
  timeZone: string;
}

/**
 * What deleting the existing data of the scope removes, from its preview:
 * its counts and the years of its period, one year showing once. Before
 * that, what the preview waits for.
 */
function existingDataText(
  t: TFunction,
  { scoped, periodValid, preview, failed, lng, timeZone }: ExistingData,
) {
  if (!scoped) {
    return t("blockRules.create.chooseScope");
  }
  if (!periodValid) {
    return t("blockRules.create.periodToCount");
  }
  if (preview === undefined) {
    return failed
      ? t("blockRules.create.countFailed")
      : t("blockRules.create.counting");
  }
  if (preview.samples + preview.workouts === 0) {
    return t("blockRules.create.noData");
  }
  const data = previewDataText(t, preview, lng);
  if (preview.period === undefined) {
    return t("blockRules.create.deletes", { data });
  }
  const { from, to } = periodYears(preview.period, lng, timeZone);
  return from === to
    ? t("blockRules.create.deletesInYear", { data, year: from })
    : t("blockRules.create.deletesBetweenYears", { data, from, to });
}
