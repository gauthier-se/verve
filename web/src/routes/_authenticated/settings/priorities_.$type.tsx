import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import {
  getMetricSourcesOptions,
  listMetricsOptions,
} from "@/api/generated/@tanstack/react-query.gen";
import { NotFound } from "@/components/not-found";
import { isDiscrete, metricName } from "@/components/priorities/metric-types";
import { PriorityEditor } from "@/components/priorities/priority-editor";

export const Route = createFileRoute(
  "/_authenticated/settings/priorities_/$type",
)({
  component: SourcePriorityEditor,
});

/**
 * The editor of the priorities of the sources of one metric type, under the
 * name of the type. A key that the metric types do not list shows the
 * not-found page.
 */
function SourcePriorityEditor() {
  const { t, i18n } = useTranslation();
  const { type } = Route.useParams();
  const metrics = useQuery(listMetricsOptions());
  const metric = metrics.data?.items.find(({ key }) => key === type);
  const priorities = useQuery({
    ...getMetricSourcesOptions({ path: { type } }),
    enabled: metric !== undefined,
  });

  if (metrics.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(metrics.error, i18n)}
      </p>
    );
  }
  if (metrics.data === undefined) {
    return null;
  }
  if (metric === undefined) {
    return <NotFound />;
  }
  const name = metricName(metric, i18n);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="font-heading text-2xl font-semibold">{name}</h1>
        <p className="text-muted-foreground">
          {t("sourcePriorities.editor.description")}
        </p>
      </div>
      {priorities.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(priorities.error, i18n)}
        </p>
      )}
      {priorities.data && (
        <PriorityEditor
          key={type}
          type={type}
          typeName={name}
          priorities={priorities.data}
          discrete={isDiscrete(metric)}
        />
      )}
    </div>
  );
}
