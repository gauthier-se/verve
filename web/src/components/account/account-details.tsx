import { useTranslation } from "react-i18next";

import type { CurrentUser } from "@/api/generated";
import { roleLabel } from "@/components/account/labels";

interface AccountDetailsProps {
  /** The user of the session. */
  user: CurrentUser;
}

/** The username of the user, their email when they have one, and their role. */
export function AccountDetails({ user }: AccountDetailsProps) {
  const { t } = useTranslation();

  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2">
      <dt className="text-muted-foreground">{t("account.username")}</dt>
      <dd className="break-words">{user.username}</dd>
      {user.email !== undefined && (
        <>
          <dt className="text-muted-foreground">{t("account.email")}</dt>
          <dd className="break-words">{user.email}</dd>
        </>
      )}
      <dt className="text-muted-foreground">{t("account.role")}</dt>
      <dd>{roleLabel(t, user.role)}</dd>
    </dl>
  );
}
