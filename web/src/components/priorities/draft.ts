import type { MetricPriorities } from "@/api/generated";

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
