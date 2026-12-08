import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import { listAdminUsersInfiniteOptions } from "@/api/generated/@tanstack/react-query.gen";
import { InviteUserDialog } from "@/components/admin/invite-user-dialog";
import { UsersTable } from "@/components/admin/users-table";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/admin/users")({
  component: Users,
});

/**
 * The users of the instance, newest first, in a table whose next pages load
 * on demand, with the actions on their accounts, and the dialog that invites
 * one.
 */
function Users() {
  const { t, i18n } = useTranslation();
  const { user } = Route.useRouteContext();
  const headingId = useId();
  const users = useInfiniteQuery({
    ...listAdminUsersInfiniteOptions(),
    // The first page, without a cursor.
    initialPageParam: {},
    getNextPageParam: (page) => page.nextCursor,
  });
  const items = users.data?.pages.flatMap((page) => page.items);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 id={headingId} className="font-heading text-2xl font-semibold">
            {t("users.title")}
          </h1>
          <p className="text-muted-foreground">{t("users.description")}</p>
        </div>
        <InviteUserDialog />
      </div>
      {users.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(users.error, i18n)}
        </p>
      )}
      {items && (
        <UsersTable
          users={items}
          timeZone={user.timezone}
          currentUserId={user.id}
          aria-labelledby={headingId}
        />
      )}
      {users.hasNextPage && (
        <Button
          variant="outline"
          size="lg"
          className="min-h-11 self-center"
          disabled={users.isFetchingNextPage}
          onClick={() => {
            void users.fetchNextPage();
          }}
        >
          {t("users.more")}
        </Button>
      )}
    </div>
  );
}
