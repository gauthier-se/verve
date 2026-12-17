import { createFileRoute, Outlet } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { SectionLayout } from "@/components/layout/section-layout";
import { NotFound } from "@/components/not-found";

/**
 * The parent of the settings pages of the account, with their navigation. A
 * path below it that no page has shows the not-found page in the layout.
 */
export const Route = createFileRoute("/_authenticated/settings")({
  component: Settings,
  notFoundComponent: NotFound,
});

function Settings() {
  const { t } = useTranslation();

  return (
    <SectionLayout
      label={t("settings.navigation")}
      pages={[
        { to: "/settings/account", label: t("account.title") },
        { to: "/settings/preferences", label: t("preferences.title") },
        { to: "/settings/sessions", label: t("sessions.title") },
        { to: "/settings/security", label: t("securityActivity.title") },
        { to: "/settings/tokens", label: t("tokens.title") },
        { to: "/settings/sources", label: t("sources.title") },
        { to: "/settings/priorities", label: t("sourcePriorities.title") },
        { to: "/settings/block-rules", label: t("blockRules.title") },
        {
          to: "/settings/health-auto-export",
          label: t("healthAutoExport.title"),
        },
      ]}
    >
      <Outlet />
    </SectionLayout>
  );
}
