import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type MouseEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import { listHealthAutoExportAutomationsOptions } from "@/api/generated/@tanstack/react-query.gen";
import { AutomationsTable } from "@/components/health-auto-export/automations-table";
import { ConnectWizard } from "@/components/health-auto-export/connect-wizard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";

export const Route = createFileRoute(
  "/_authenticated/settings/health-auto-export",
)({
  component: HealthAutoExport,
});

/**
 * The Health Auto Export automations of the user, newest request first, in a
 * table where each can be forgotten, or what Health Auto Export does while
 * there is none, and the wizard that connects it. The wizard belongs to the
 * page, so that it stays open when the first automation replaces the
 * explanation with the table.
 */
function HealthAutoExport() {
  const { t, i18n } = useTranslation();
  const { user } = Route.useRouteContext();
  const headingId = useId();
  // Takes the focus from a forget action that leaves the page.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const automations = useQuery(listHealthAutoExportAutomationsOptions());
  const items = automations.data?.items;
  const empty = items?.length === 0;
  const [connectOpen, setConnectOpen] = useState(false);
  // The button that opened the wizard, which takes the focus back.
  const connectTrigger = useRef<HTMLElement | null>(null);

  const openConnection = (event: MouseEvent<HTMLButtonElement>) => {
    connectTrigger.current = event.currentTarget;
    setConnectOpen(true);
  };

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
            {t("healthAutoExport.title")}
          </h1>
          <p className="text-muted-foreground">
            {t("healthAutoExport.description")}
          </p>
        </div>
        {(automations.isError || (items !== undefined && !empty)) && (
          <ConnectButton onClick={openConnection} />
        )}
      </div>
      {automations.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(automations.error, i18n)}
        </p>
      )}
      {empty && <EmptyState onConnect={openConnection} />}
      {items !== undefined && !empty && (
        <AutomationsTable
          automations={items}
          timeZone={user.timezone}
          focusAfterForget={headingRef}
          aria-labelledby={headingId}
        />
      )}
      <Dialog open={connectOpen} onOpenChange={setConnectOpen}>
        <DialogContent
          className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-2xl"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const trigger = connectTrigger.current;
            (trigger?.isConnected ? trigger : headingRef.current)?.focus();
          }}
        >
          <ConnectWizard />
        </DialogContent>
      </Dialog>
    </div>
  );
}

interface ConnectButtonProps {
  variant?: "outline";
  /** Opens the wizard. */
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}

/** The button that opens the wizard that connects Health Auto Export. */
function ConnectButton({ variant, onClick }: ConnectButtonProps) {
  const { t } = useTranslation();

  return (
    <Button
      variant={variant}
      size="lg"
      className="min-h-11 px-4"
      onClick={onClick}
    >
      {t("healthAutoExport.connect.open")}
    </Button>
  );
}

interface EmptyStateProps {
  /** Opens the wizard. */
  onConnect: (event: MouseEvent<HTMLButtonElement>) => void;
}

/**
 * What Health Auto Export does, in place of the table while the user has no
 * automation, with the button that connects it.
 */
function EmptyState({ onConnect }: EmptyStateProps) {
  const { t } = useTranslation();
  const headingId = useId();

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col items-start gap-4 rounded-xl border border-dashed p-6"
    >
      <div className="flex flex-col gap-2">
        <h2 id={headingId} className="font-heading text-lg font-medium">
          {t("healthAutoExport.empty.title")}
        </h2>
        <p className="text-muted-foreground">
          {t("healthAutoExport.empty.description")}
        </p>
      </div>
      <ConnectButton variant="outline" onClick={onConnect} />
    </section>
  );
}
