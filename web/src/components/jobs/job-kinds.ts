import type { TFunction } from "i18next";

/**
 * The job kinds that the web app knows: those that the Go packages of
 * internal register. A newer server can send others.
 */
export const jobKinds = [
  "import.xml",
  "import.native",
  "import.hae",
  "backup.run",
  "backup.create",
  "data.delete",
  "sources.merge",
  "account.delete",
  "aggregate.recompute",
  "cleanup.inbox",
  "cleanup.sessions",
  "cleanup.uploads",
  "audit.purge",
  "jobs.purge",
] as const;

export type JobKind = (typeof jobKinds)[number];

/**
 * The names of the known job kinds. Each key is written out, so that the
 * extraction of the translations finds it.
 */
function kindLabels(t: TFunction): Record<JobKind, string> {
  return {
    "import.xml": t("jobKinds.import.xml"),
    "import.native": t("jobKinds.import.native"),
    "import.hae": t("jobKinds.import.hae"),
    "backup.run": t("jobKinds.backup.run"),
    "backup.create": t("jobKinds.backup.create"),
    "data.delete": t("jobKinds.data.delete"),
    "sources.merge": t("jobKinds.sources.merge"),
    "account.delete": t("jobKinds.account.delete"),
    "aggregate.recompute": t("jobKinds.aggregate.recompute"),
    "cleanup.inbox": t("jobKinds.cleanup.inbox"),
    "cleanup.sessions": t("jobKinds.cleanup.sessions"),
    "cleanup.uploads": t("jobKinds.cleanup.uploads"),
    "audit.purge": t("jobKinds.audit.purge"),
    "jobs.purge": t("jobKinds.jobs.purge"),
  };
}

function isJobKind(kind: string): kind is JobKind {
  return (jobKinds as readonly string[]).includes(kind);
}

/**
 * The name of the job kind `kind`, translated with `t`. A kind that the web
 * app does not know, from a newer server, shows as is.
 */
export function jobKindLabel(t: TFunction, kind: string): string {
  return isJobKind(kind) ? kindLabels(t)[kind] : kind;
}
