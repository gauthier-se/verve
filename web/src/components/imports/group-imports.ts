import type { ImportCounters, ImportSummary } from "@/api/generated";

/** The requests of one batched run, shown as one row. */
export interface ImportGroup {
  kind: "group";
  /** Identifies the group among the entries of the list. */
  key: string;
  sessionId: string;
  origin: ImportSummary["origin"];
  automationName?: string;
  /** The imports of the run, in the order of the list. */
  imports: ImportSummary[];
  /** The creation date of the newest import. */
  createdAt: string;
  status: ImportSummary["status"];
  /** The sum of the total counters of the imports. */
  total: ImportCounters;
}

/** An import that is a row of its own. */
export interface ImportSingle {
  kind: "single";
  key: string;
  summary: ImportSummary;
}

export type ImportEntry = ImportGroup | ImportSingle;

/**
 * Groups the consecutive imports of the list that share a `sessionId`, as
 * the requests of one batched run. An import whose `sessionId` no neighbor
 * shares, or that has none, stays a row of its own.
 */
export function groupImports(imports: readonly ImportSummary[]): ImportEntry[] {
  const entries: ImportEntry[] = [];
  const seen = new Map<string, number>();
  let i = 0;
  for (let first = imports[i]; first !== undefined; first = imports[i]) {
    const sessionId = first.client?.sessionId;
    let end = i + 1;
    if (sessionId !== undefined && sessionId !== "") {
      while (imports[end]?.client?.sessionId === sessionId) {
        end++;
      }
    }
    if (end - i < 2 || sessionId === undefined) {
      entries.push({ kind: "single", key: String(first.id), summary: first });
    } else {
      const occurrence = seen.get(sessionId) ?? 0;
      seen.set(sessionId, occurrence + 1);
      entries.push(
        group(
          imports.slice(i, end),
          sessionId,
          occurrence === 0 ? sessionId : `${sessionId}#${String(occurrence)}`,
        ),
      );
    }
    i = end;
  }
  return entries;
}

function group(
  imports: ImportSummary[],
  sessionId: string,
  key: string,
): ImportGroup {
  const [first] = imports as [ImportSummary, ...ImportSummary[]];
  const automationName = imports.find(
    (summary) => summary.client?.automationName,
  )?.client?.automationName;
  return {
    kind: "group",
    key: `group:${key}`,
    sessionId,
    origin: first.origin,
    ...(automationName !== undefined && { automationName }),
    imports,
    createdAt: imports.reduce(
      (newest, summary) =>
        Date.parse(summary.createdAt) > Date.parse(newest)
          ? summary.createdAt
          : newest,
      first.createdAt,
    ),
    status: groupStatus(imports),
    total: sumCounters(imports),
  };
}

function groupStatus(imports: ImportSummary[]): ImportSummary["status"] {
  if (imports.some((summary) => summary.status === "running")) {
    return "running";
  }
  if (imports.some((summary) => summary.status === "queued")) {
    return "queued";
  }
  if (imports.some((summary) => summary.status === "failed")) {
    return "failed";
  }
  if (imports.some((summary) => summary.status === "cancelled")) {
    return "cancelled";
  }
  return "completed";
}

function sumCounters(imports: ImportSummary[]): ImportCounters {
  const total = { ...imports[0]?.report.total };
  for (const key of Object.keys(total) as (keyof ImportCounters)[]) {
    total[key] = imports.reduce(
      (sum, summary) => sum + summary.report.total[key],
      0,
    );
  }
  return total as ImportCounters;
}
