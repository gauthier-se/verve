import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import { listMetricsOptions } from "@/api/generated/@tanstack/react-query.gen";
import { typesWithData } from "@/components/priorities/metric-types";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/settings/priorities")({
  component: SourcePriorities,
});

const typeLinkClassName =
  "flex min-h-11 items-center rounded-lg px-3 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50";

/**
 * The metric types that the user has data of, each leading to the editor of
 * the priorities of its sources, or where data comes from while there is
 * none.
 */
function SourcePriorities() {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const metrics = useQuery(listMetricsOptions());
  const types = metrics.data ? typesWithData(metrics.data.items, i18n) : [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 id={headingId} className="font-heading text-2xl font-semibold">
          {t("sourcePriorities.title")}
        </h1>
        <p className="text-muted-foreground">
          {t("sourcePriorities.description")}
        </p>
      </div>
      {metrics.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(metrics.error, i18n)}
        </p>
      )}
      {metrics.data &&
        (types.length === 0 ? (
          <EmptyState />
        ) : (
          <ul aria-labelledby={headingId} className="flex flex-col gap-1">
            {types.map(({ metric, name }) => (
              <li key={metric.key}>
                <Link
                  to="/settings/priorities/$type"
                  params={{ type: metric.key }}
                  className={typeLinkClassName}
                >
                  {name}
                </Link>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}

/**
 * Where the data comes from, in place of the list while the user has no
 * data, with a link to the imports page.
 */
function EmptyState() {
  const { t } = useTranslation();
  const headingId = useId();

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col items-start gap-4 rounded-xl border border-dashed p-6"
    >
      <div className="flex flex-col gap-2">
        <h2 id={headingId} className="font-heading text-lg font-medium">
          {t("sourcePriorities.empty.title")}
        </h2>
        <p className="text-muted-foreground">
          {t("sourcePriorities.empty.description")}
        </p>
      </div>
      <Button asChild variant="outline" size="lg" className="min-h-11">
        <Link to="/imports">{t("sourcePriorities.empty.imports")}</Link>
      </Button>
    </section>
  );
}
