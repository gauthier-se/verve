import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import { getAdminSettingsOptions } from "@/api/generated/@tanstack/react-query.gen";
import { settingsGroups } from "@/components/instance-settings/groups";

export const Route = createFileRoute("/_authenticated/admin/settings")({
  component: InstanceSettingsPage,
});

/**
 * The settings of the instance, in the groups of the API and their order,
 * each saved on its own (FR-14 of Accounts and administration).
 */
function InstanceSettingsPage() {
  const { t, i18n } = useTranslation();
  const settings = useQuery(getAdminSettingsOptions());

  return (
    <div className="flex flex-col gap-8">
      <h1 className="font-heading text-2xl font-semibold">
        {t("instanceSettings.title")}
      </h1>
      {settings.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(settings.error, i18n)}
        </p>
      )}
      {settings.data?.groups.map((group) => {
        const Group = settingsGroups[group.key];
        return Group === undefined ? null : (
          <Group key={group.key} group={group} />
        );
      })}
    </div>
  );
}
