import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import { listSourcesOptions } from "@/api/generated/@tanstack/react-query.gen";
import { SourcesTable } from "@/components/sources/sources-table";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/settings/sources")({
  component: Sources,
});

/**
 * The sources of the data of the user: a table of them, or where they come
 * from while there is none.
 */
function Sources() {
  const { t, i18n } = useTranslation();
  const { user } = Route.useRouteContext();
  const headingId = useId();
  const sources = useQuery(listSourcesOptions());

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 id={headingId} className="font-heading text-2xl font-semibold">
          {t("sources.title")}
        </h1>
        <p className="text-muted-foreground">{t("sources.description")}</p>
      </div>
      {sources.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(sources.error, i18n)}
        </p>
      )}
      {sources.data &&
        (sources.data.items.length === 0 ? (
          <EmptyState />
        ) : (
          <SourcesTable
            sources={sources.data.items}
            timeZone={user.timezone}
            aria-labelledby={headingId}
          />
        ))}
    </div>
  );
}

/**
 * Where the sources come from, in place of the table while the user has
 * none, with a link to the imports page.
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
          {t("sources.empty.title")}
        </h2>
        <p className="text-muted-foreground">
          {t("sources.empty.description")}
        </p>
      </div>
      <Button asChild variant="outline" size="lg" className="min-h-11">
        <Link to="/imports">{t("sources.empty.imports")}</Link>
      </Button>
    </section>
  );
}
