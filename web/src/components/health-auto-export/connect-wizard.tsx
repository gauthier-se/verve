import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type { HaeAutomation } from "@/api/generated";
import {
  createTokenMutation,
  listHealthAutoExportAutomationsOptions,
  listTokensQueryKey,
} from "@/api/generated/@tanstack/react-query.gen";
import { useAppForm } from "@/components/form/app-form";
import {
  ConnectionFields,
  healthAutoExportUrl,
} from "@/components/health-auto-export/connection-fields";
import { presetScopes, tokenNameError } from "@/components/tokens/new-token";
import { Button } from "@/components/ui/button";
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { docsLinks } from "@/lib/docs";

/** The steps of the wizard, in order. */
const steps = ["token", "connection", "automations", "sync"] as const;

type Step = (typeof steps)[number];

/** The look of the links of the wizard, as tall as a touch target. */
const linkClass =
  "inline-flex min-h-11 items-center self-start font-medium text-primary underline underline-offset-4";

/** How often the last step fetches the automations, in milliseconds. */
const syncPollMs = 5_000;

/** The name of the token by default: the name of the app, never translated. */
const defaultTokenName = "Health Auto Export";

/**
 * The content of the "Connect Health Auto Export" dialog, which unmounts when
 * the dialog closes. It creates a token with the Health Auto Export preset,
 * shows the URL and the header to enter in the app, the recommended
 * automations, then waits for their first sync. The full token lives only in
 * the result of its mutation,
 * which is never cached once nothing observes it, so the token leaves memory
 * with the wizard, while the list of tokens is fetched again with it.
 */
export function ConnectWizard() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>("token");
  // The first sync is the first request after this time.
  const [startedAt] = useState(() => Date.now());
  const create = useMutation({
    ...createTokenMutation(),
    gcTime: 0,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: listTokensQueryKey() });
      setStep("connection");
    },
  });
  const token = create.data?.token;

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{t("healthAutoExport.connect.title")}</DialogTitle>
        <DialogDescription>
          {t("healthAutoExport.connect.description")}
        </DialogDescription>
      </DialogHeader>
      {step === "token" && (
        <TokenStep
          pending={create.isPending}
          error={create.error}
          onCreate={(name) => {
            create.mutate({
              body: { name, scopes: presetScopes.healthAutoExport },
            });
          }}
        />
      )}
      {step === "connection" && token !== undefined && (
        <ConnectionStep
          token={token}
          onNext={() => {
            setStep("automations");
          }}
        />
      )}
      {step === "automations" && (
        <AutomationsStep
          onBack={() => {
            setStep("connection");
          }}
          onNext={() => {
            setStep("sync");
          }}
        />
      )}
      {step === "sync" && (
        <SyncStep
          startedAt={startedAt}
          onBack={() => {
            setStep("automations");
          }}
        />
      )}
    </div>
  );
}

interface StepSectionProps {
  step: Step;
  title: string;
  children: ReactNode;
}

/**
 * A step of the wizard, named by its heading, which announces its position
 * and takes the focus when the step shows, so that a screen reader reads it.
 */
function StepSection({ step, title, children }: StepSectionProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    // Before the dialog moves the focus on open, which leaves a focus that
    // is already inside it.
    headingRef.current?.focus();
  }, [step]);

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h3
        ref={headingRef}
        id={headingId}
        tabIndex={-1}
        className="font-heading font-medium outline-none"
      >
        {t("healthAutoExport.connect.step", {
          current: steps.indexOf(step) + 1,
          total: steps.length,
          title,
        })}
      </h3>
      {children}
    </section>
  );
}

interface TokenStepProps {
  pending: boolean;
  /** The error of a creation that failed, as the API answered it. */
  error: unknown;
  /** Creates the token named `name`. */
  onCreate: (name: string) => void;
}

/** The first step: the name of the token, "Health Auto Export" by default. */
function TokenStep({ pending, error, onCreate }: TokenStepProps) {
  const { t, i18n } = useTranslation();
  const form = useAppForm({
    defaultValues: { name: defaultTokenName },
    onSubmit: ({ value }) => {
      onCreate(value.name.trim());
    },
  });

  return (
    <StepSection step="token" title={t("healthAutoExport.connect.token.title")}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <p className="text-muted-foreground">
          {t("healthAutoExport.connect.token.description")}
        </p>
        {error !== null && error !== undefined && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(error, i18n)}
          </p>
        )}
        <form.AppField
          name="name"
          validators={{ onChange: ({ value }) => tokenNameError(t, value) }}
        >
          {(field) => (
            <field.TextField
              label={t("healthAutoExport.connect.token.name")}
              autoComplete="off"
            />
          )}
        </form.AppField>
        <DialogFooter>
          <DialogClose asChild>
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="min-h-11"
            >
              {t("healthAutoExport.connect.cancel")}
            </Button>
          </DialogClose>
          <Button
            type="submit"
            size="lg"
            className="min-h-11"
            disabled={pending}
          >
            {t("healthAutoExport.connect.token.submit")}
          </Button>
        </DialogFooter>
      </form>
    </StepSection>
  );
}

interface ConnectionStepProps {
  token: string;
  onNext: () => void;
}

/** The second step: the URL and the header, with the token shown once. */
function ConnectionStep({ token, onNext }: ConnectionStepProps) {
  const { t } = useTranslation();

  return (
    <StepSection
      step="connection"
      title={t("healthAutoExport.connect.connection.title")}
    >
      <p className="text-muted-foreground">
        {t("healthAutoExport.connect.connection.description")}
      </p>
      <ConnectionFields token={token} />
      <DialogFooter>
        <CloseButton />
        <Button size="lg" className="min-h-11" onClick={onNext}>
          {t("healthAutoExport.connect.next")}
        </Button>
      </DialogFooter>
    </StepSection>
  );
}

interface AutomationsStepProps {
  onBack: () => void;
  onNext: () => void;
}

/**
 * The third step: the automations that the guide recommends, the settings
 * that they share with the reason of each, and a link to the guide. The
 * guide opens apart from the wizard, which would lose its token on leaving
 * the page.
 */
function AutomationsStep({ onBack, onNext }: AutomationsStepProps) {
  const { t } = useTranslation();
  const recommendedId = useId();
  const sharedId = useId();

  const recommended = [
    {
      name: t("healthAutoExport.connect.automations.metrics.name"),
      data: t("healthAutoExport.connect.automations.metrics.data"),
      settings: t("healthAutoExport.connect.automations.metrics.settings"),
      frequency: t("healthAutoExport.connect.automations.metrics.frequency"),
    },
    {
      name: t("healthAutoExport.connect.automations.sleep.name"),
      data: t("healthAutoExport.connect.automations.sleep.data"),
      settings: t("healthAutoExport.connect.automations.sleep.settings"),
      frequency: t("healthAutoExport.connect.automations.sleep.frequency"),
    },
    {
      name: t("healthAutoExport.connect.automations.workouts.name"),
      data: t("healthAutoExport.connect.automations.workouts.data"),
      settings: t("healthAutoExport.connect.automations.workouts.settings"),
      frequency: t("healthAutoExport.connect.automations.workouts.frequency"),
    },
    {
      name: t("healthAutoExport.connect.automations.events.name"),
      data: t("healthAutoExport.connect.automations.events.data"),
      settings: t("healthAutoExport.connect.automations.events.settings"),
      frequency: t("healthAutoExport.connect.automations.events.frequency"),
    },
  ];
  const shared = [
    {
      setting: t("healthAutoExport.connect.shared.automationType"),
      value: t("healthAutoExport.connect.shared.restApi"),
      why: t("healthAutoExport.connect.shared.why.receivesPushes"),
    },
    {
      setting: t("healthAutoExport.connect.shared.url"),
      value: healthAutoExportUrl(),
      why: t("healthAutoExport.connect.shared.why.endpoint"),
    },
    {
      setting: t("healthAutoExport.connect.shared.headers"),
      value: t("healthAutoExport.connect.shared.header"),
      why: t("healthAutoExport.connect.shared.why.refusesWithoutToken"),
    },
    {
      setting: t("healthAutoExport.connect.shared.exportFormat"),
      value: t("healthAutoExport.connect.shared.json"),
      why: t("healthAutoExport.connect.shared.why.refusesCsv"),
    },
    {
      setting: t("healthAutoExport.connect.shared.exportVersion"),
      value: t("healthAutoExport.connect.shared.version2"),
      why: t("healthAutoExport.connect.shared.why.noVersion1"),
    },
    {
      setting: t("healthAutoExport.connect.shared.dateRange"),
      value: t("healthAutoExport.connect.shared.sinceLastSync"),
      why: t("healthAutoExport.connect.shared.why.skippedRunLosesNothing"),
    },
    {
      setting: t("healthAutoExport.connect.shared.batchRequests"),
      value: t("healthAutoExport.connect.shared.on"),
      why: t("healthAutoExport.connect.shared.why.splitsLargeExports"),
    },
    {
      setting: t("healthAutoExport.connect.shared.enabled"),
      value: t("healthAutoExport.connect.shared.onOnceSet"),
    },
  ];

  return (
    <StepSection
      step="automations"
      title={t("healthAutoExport.connect.automations.title")}
    >
      <p className="text-muted-foreground">
        {t("healthAutoExport.connect.automations.description")}
      </p>
      <h4 id={recommendedId} className="font-medium">
        {t("healthAutoExport.connect.automations.recommended")}
      </h4>
      <Table aria-labelledby={recommendedId}>
        <TableHeader>
          <TableRow>
            <TableHead>
              {t("healthAutoExport.connect.automations.columns.automation")}
            </TableHead>
            <TableHead>
              {t("healthAutoExport.connect.automations.columns.data")}
            </TableHead>
            <TableHead>
              {t("healthAutoExport.connect.automations.columns.settings")}
            </TableHead>
            <TableHead>
              {t("healthAutoExport.connect.automations.columns.frequency")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {recommended.map((automation) => (
            <TableRow key={automation.name}>
              <TableCell className="font-medium">{automation.name}</TableCell>
              <TableCell className="whitespace-normal">
                {automation.data}
              </TableCell>
              <TableCell className="whitespace-normal">
                {automation.settings}
              </TableCell>
              <TableCell className="whitespace-normal">
                {automation.frequency}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <h4 id={sharedId} className="font-medium">
        {t("healthAutoExport.connect.shared.title")}
      </h4>
      <Table aria-labelledby={sharedId}>
        <TableHeader>
          <TableRow>
            <TableHead>
              {t("healthAutoExport.connect.shared.columns.setting")}
            </TableHead>
            <TableHead>
              {t("healthAutoExport.connect.shared.columns.value")}
            </TableHead>
            <TableHead>
              {t("healthAutoExport.connect.shared.columns.why")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shared.map(({ setting, value, why }) => (
            <TableRow key={setting}>
              <TableCell className="font-medium">{setting}</TableCell>
              <TableCell className="whitespace-normal wrap-anywhere">
                {value}
              </TableCell>
              <TableCell className="whitespace-normal">{why}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <a
        href={docsLinks.healthAutoExportGuide}
        target="_blank"
        rel="noreferrer"
        className={linkClass}
      >
        {t("healthAutoExport.connect.automations.guide")}
      </a>
      <DialogFooter>
        <CloseButton />
        <Button
          variant="outline"
          size="lg"
          className="min-h-11"
          onClick={onBack}
        >
          {t("healthAutoExport.connect.back")}
        </Button>
        <Button size="lg" className="min-h-11" onClick={onNext}>
          {t("healthAutoExport.connect.next")}
        </Button>
      </DialogFooter>
    </StepSection>
  );
}

/** How far the first sync of the app went. */
type SyncStatus = "waiting" | "request" | "data";

/**
 * How far the first sync went after `startedAt`: no automation sent a
 * request since, one did, or one of those also brought data since.
 */
function syncStatus(
  automations: HaeAutomation[] | undefined,
  startedAt: number,
): SyncStatus {
  const since = (time: string | undefined) =>
    time !== undefined && Date.parse(time) > startedAt;
  const requested = (automations ?? []).filter((automation) =>
    since(automation.lastRequestAt),
  );
  if (requested.some((automation) => since(automation.lastDataAt))) {
    return "data";
  }
  return requested.length > 0 ? "request" : "waiting";
}

interface SyncStepProps {
  /** When the wizard started, in milliseconds since the epoch. */
  startedAt: number;
  onBack: () => void;
}

/**
 * The last step: fetches the automations every 5 seconds and says how far
 * the first sync went, with a link to the imports page, whose report tells
 * why an import failed. The automations are those of the page, which lists
 * them as they come.
 */
function SyncStep({ startedAt, onBack }: SyncStepProps) {
  const { t, i18n } = useTranslation();
  const automations = useQuery({
    ...listHealthAutoExportAutomationsOptions(),
    refetchInterval: syncPollMs,
  });
  const statusTexts: Record<SyncStatus, string> = {
    waiting: t("healthAutoExport.connect.sync.waiting"),
    request: t("healthAutoExport.connect.sync.request"),
    data: t("healthAutoExport.connect.sync.data"),
  };

  return (
    <StepSection step="sync" title={t("healthAutoExport.connect.sync.title")}>
      <p className="text-muted-foreground">
        {t("healthAutoExport.connect.sync.description")}
      </p>
      <p role="status" className="font-medium">
        {statusTexts[syncStatus(automations.data?.items, startedAt)]}
      </p>
      {automations.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(automations.error, i18n)}
        </p>
      )}
      <p className="text-muted-foreground">
        {t("healthAutoExport.connect.sync.imports")}
      </p>
      <Link to="/imports" className={linkClass}>
        {t("healthAutoExport.connect.sync.importsLink")}
      </Link>
      <DialogFooter>
        <Button
          variant="outline"
          size="lg"
          className="min-h-11"
          onClick={onBack}
        >
          {t("healthAutoExport.connect.back")}
        </Button>
        <DialogClose asChild>
          <Button type="button" size="lg" className="min-h-11">
            {t("healthAutoExport.connect.done")}
          </Button>
        </DialogClose>
      </DialogFooter>
    </StepSection>
  );
}

/** The button that closes the wizard, from a step after the token. */
function CloseButton() {
  const { t } = useTranslation();

  return (
    <DialogClose asChild>
      <Button type="button" variant="outline" size="lg" className="min-h-11">
        {t("healthAutoExport.connect.close")}
      </Button>
    </DialogClose>
  );
}
