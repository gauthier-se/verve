import type { InfiniteData, QueryClient } from "@tanstack/react-query";

import type { AdminUser, PageAdminUser } from "@/api/generated";
import { listAdminUsersInfiniteQueryKey } from "@/api/generated/@tanstack/react-query.gen";

/**
 * Puts `user`, as the API answered a change of it, in place of the user of
 * the same id in the pages of users that the users page loaded.
 */
export function replaceListedUser(queryClient: QueryClient, user: AdminUser) {
  queryClient.setQueryData<InfiniteData<PageAdminUser>>(
    listAdminUsersInfiniteQueryKey(),
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          items: page.items.map((item) => (item.id === user.id ? user : item)),
        })),
      },
  );
}
