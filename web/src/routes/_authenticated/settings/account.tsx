import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { AccountDetails } from "@/components/account/account-details";
import { DeleteAccount } from "@/components/account/delete-account";
import { PasswordForm } from "@/components/account/password-form";
import { TimezoneForm } from "@/components/account/timezone-form";

export const Route = createFileRoute("/_authenticated/settings/account")({
  component: Account,
});

/**
 * The account of the user of the session: its details, the change of its
 * password and of its timezone, and its deletion.
 */
function Account() {
  const { t } = useTranslation();
  const { user } = Route.useRouteContext();

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4">
        <h1 className="font-heading text-2xl font-semibold">
          {t("account.title")}
        </h1>
        <AccountDetails user={user} />
      </div>
      <PasswordForm />
      <TimezoneForm user={user} />
      <DeleteAccount />
    </div>
  );
}
