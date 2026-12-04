import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { listSessionsOptions } from "@/api/generated/@tanstack/react-query.gen";
import { SessionsTable } from "@/components/sessions/sessions-table";

export const Route = createFileRoute("/_authenticated/settings/sessions")({
  component: Sessions,
});

/** The sessions of the user of the session, in a table. */
function Sessions() {
  const { t } = useTranslation();
  const { user } = Route.useRouteContext();
  const headingId = useId();
  const sessions = useQuery(listSessionsOptions());

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 id={headingId} className="font-heading text-2xl font-semibold">
          {t("sessions.title")}
        </h1>
        <p className="text-muted-foreground">{t("sessions.description")}</p>
      </div>
      {sessions.data && (
        <SessionsTable
          sessions={sessions.data.items}
          timeZone={user.timezone}
          aria-labelledby={headingId}
        />
      )}
    </div>
  );
}
