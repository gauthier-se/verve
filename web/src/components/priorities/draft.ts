import type {
  MetricPriorities,
  SetMetricSourcesInputBody,
} from "@/api/generated";

/**
 * Priorities as the editor shows them: the sources in order, the ignored
 * ones and the combine mode, which the user changes before saving them.
 */
export type Draft = MetricPriorities;

/**
 * `draft` with the source of `id` moved from the sources in order to the
 * end of the ignored ones.
 */
export function ignoreSource(draft: Draft, id: number): Draft {
  const source = draft.order.find((candidate) => candidate.id === id);
  if (source === undefined) {
    return draft;
  }
  return {
    ...draft,
    order: draft.order.filter((candidate) => candidate.id !== id),
    ignored: [...draft.ignored, source],
  };
}

/**
 * `draft` with the ignored source of `id` moved to the end of the sources in
 * order.
 */
export function restoreSource(draft: Draft, id: number): Draft {
  const source = draft.ignored.find((candidate) => candidate.id === id);
  if (source === undefined) {
    return draft;
  }
  return {
    ...draft,
    order: [...draft.order, source],
    ignored: draft.ignored.filter((candidate) => candidate.id !== id),
  };
}

/** The ids of `sources`, in order. */
function ids(sources: Draft["order"]) {
  return sources.map(({ id }) => id);
}

/**
 * Tells whether `a` and `b` set the same priorities: the same sources in the
 * same order, the same ignored sources, and the same combine mode.
 */
export function samePriorities(a: Draft, b: Draft): boolean {
  const sameIds = (x: number[], y: number[]) =>
    x.length === y.length && x.every((id, index) => id === y[index]);
  return (
    a.combine === b.combine &&
    sameIds(ids(a.order), ids(b.order)) &&
    sameIds(ids(a.ignored), ids(b.ignored))
  );
}

/** The body of the request that saves `draft`, the whole list. */
export function requestBody(draft: Draft): SetMetricSourcesInputBody {
  return {
    order: ids(draft.order),
    ignored: ids(draft.ignored),
    combine: draft.combine,
  };
}
