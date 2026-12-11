import type { QueryClient } from "@tanstack/react-query";

import type { Source, SourcesOutputBody } from "@/api/generated";
import { listSourcesQueryKey } from "@/api/generated/@tanstack/react-query.gen";

/**
 * Puts `source`, as the API answered a change of it, in place of the source
 * of the same id in the list of sources that the sources page loaded.
 */
export function replaceListedSource(queryClient: QueryClient, source: Source) {
  queryClient.setQueryData<SourcesOutputBody>(
    listSourcesQueryKey(),
    (data) =>
      data && {
        ...data,
        items: data.items.map((item) =>
          item.id === source.id ? source : item,
        ),
      },
  );
}

/**
 * `sources` sorted by display name for `lng`, then by id, in the order of
 * the table of the sources page.
 */
export function sortByDisplayName(sources: Source[], lng: string): Source[] {
  const collator = new Intl.Collator(lng);
  return sources.toSorted(
    (a, b) => collator.compare(a.displayName, b.displayName) || a.id - b.id,
  );
}

/**
 * The ids of the sources that a merge in progress merges others into, whose
 * data cannot be deleted until it ends.
 */
export function mergeTargets(sources: Source[]): ReadonlySet<number> {
  return new Set(
    sources.flatMap(({ mergedInto }) =>
      mergedInto === null ? [] : [mergedInto],
    ),
  );
}

/**
 * Tells whether `source` is merged into another by a merge in progress,
 * which leaves no action on it.
 */
export function isMerging(source: Source): boolean {
  return source.mergedInto !== null;
}
