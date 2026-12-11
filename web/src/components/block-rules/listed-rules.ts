import type { InfiniteData, QueryClient } from "@tanstack/react-query";

import type { BlockRule, PageBlockRule } from "@/api/generated";
import { listBlockRulesInfiniteQueryKey } from "@/api/generated/@tanstack/react-query.gen";

/** The pages of rules that the block rules page loaded. */
type ListedRules = InfiniteData<PageBlockRule>;

/**
 * Takes the rule of `id` out of the pages of rules that the block rules
 * page loaded.
 */
export function removeListedRule(queryClient: QueryClient, id: number) {
  queryClient.setQueryData<ListedRules>(
    listBlockRulesInfiniteQueryKey(),
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          items: page.items.filter((rule) => rule.id !== id),
        })),
      },
  );
}

/**
 * Puts `rule`, which the API just created, first in the pages of rules that
 * the block rules page loaded, since the newest rule comes first.
 */
export function prependListedRule(queryClient: QueryClient, rule: BlockRule) {
  queryClient.setQueryData<ListedRules>(
    listBlockRulesInfiniteQueryKey(),
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page, index) =>
          index === 0 ? { ...page, items: [rule, ...page.items] } : page,
        ),
      },
  );
}
