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
