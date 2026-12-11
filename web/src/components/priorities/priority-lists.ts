import type {
  MetricPriorities,
  MetricSource,
  SetMetricSourcesInputBody,
} from "@/api/generated";

/** A section of the priorities: the sources in order, or the ignored ones. */
export type Section = "order" | "ignored";

/**
 * `priorities` with the source of `id` moved from the other section to the
 * end of `to`. A source that the other section lacks stays where it is.
 */
export function moveSource(
  priorities: MetricPriorities,
  id: number,
  to: Section,
): MetricPriorities {
  const from: Section = to === "order" ? "ignored" : "order";
  const source = priorities[from].find((candidate) => candidate.id === id);
  if (source === undefined) {
    return priorities;
  }
  return {
    ...priorities,
    [from]: priorities[from].filter((candidate) => candidate.id !== id),
    [to]: [...priorities[to], source],
  };
}

/** The ids of `sources`, in order. */
function ids(sources: MetricSource[]) {
  return sources.map(({ id }) => id);
}

/** Tells whether `a` and `b` hold the same ids in the same order. */
function sameIds(a: number[], b: number[]) {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/**
 * Tells whether `a` and `b` set the same priorities: the same sources in the
 * same order, the same ignored sources, and the same combine mode.
 */
export function samePriorities(
  a: MetricPriorities,
  b: MetricPriorities,
): boolean {
  return (
    a.combine === b.combine &&
    sameIds(ids(a.order), ids(b.order)) &&
    sameIds(ids(a.ignored), ids(b.ignored))
  );
}

/** The body of the request that saves `priorities`, the whole list. */
export function requestBody(
  priorities: MetricPriorities,
): SetMetricSourcesInputBody {
  return {
    order: ids(priorities.order),
    ignored: ids(priorities.ignored),
    combine: priorities.combine,
  };
}
