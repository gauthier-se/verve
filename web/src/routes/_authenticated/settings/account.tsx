import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { AccountDetails } from "@/components/account/account-details";
import { PasswordForm } from "@/components/account/password-form";

export const Route = createFileRoute("/_authenticated/settings/account")({
  component: Account,
});

/** The account of the user of the session, and the change of its password. */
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
    </div>
  );
}
