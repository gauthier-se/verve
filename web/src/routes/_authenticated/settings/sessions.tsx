import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useId, useRef } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import { listSessionsOptions } from "@/api/generated/@tanstack/react-query.gen";
import { RevokeOtherSessionsDialog } from "@/components/sessions/revoke-other-sessions-dialog";
import { SessionsTable } from "@/components/sessions/sessions-table";

export const Route = createFileRoute("/_authenticated/settings/sessions")({
  component: Sessions,
});

/**
 * The sessions of the user of the session, in a table where each can be
 * revoked, and the action that signs out the others while there are any.
 */
function Sessions() {
  const { t, i18n } = useTranslation();
  const { user } = Route.useRouteContext();
  const headingId = useId();
  // Takes the focus from a revoke action that leaves the page.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const sessions = useQuery(listSessionsOptions());
  const hasOthers =
    sessions.data?.items.some((session) => !session.current) ?? false;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1
            ref={headingRef}
            id={headingId}
            tabIndex={-1}
            className="font-heading text-2xl font-semibold outline-none"
          >
            {t("sessions.title")}
          </h1>
          <p className="text-muted-foreground">{t("sessions.description")}</p>
        </div>
        {hasOthers && (
          <RevokeOtherSessionsDialog focusAfterRevoke={headingRef} />
        )}
      </div>
      {sessions.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(sessions.error, i18n)}
        </p>
      )}
      {sessions.data && (
        <SessionsTable
          sessions={sessions.data.items}
          timeZone={user.timezone}
          focusAfterRevoke={headingRef}
          aria-labelledby={headingId}
        />
      )}
    </div>
  );
}
