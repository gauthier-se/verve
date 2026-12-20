import { createFileRoute, notFound, Outlet } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ConfigWarnings } from "@/components/admin/config-warnings";
import { SectionLayout } from "@/components/layout/section-layout";
import { NotFound } from "@/components/not-found";

/**
 * The parent of the admin pages, with the configuration warnings of the
 * instance at their top, then their navigation. A member gets the not-found
 * page, as for a page that does not exist. For an admin, a path below it that
 * no page has shows the not-found page in the layout.
 */
export const Route = createFileRoute("/_authenticated/admin")({
  beforeLoad: ({ context: { user } }) => {
    if (user.role !== "admin") {
      throw notFound();
    }
  },
  component: Admin,
  notFoundComponent: NotFound,
});

function Admin() {
  const { t } = useTranslation();

  return (
    <>
      <ConfigWarnings />
      <SectionLayout
        label={t("admin.navigation")}
        pages={[
          { to: "/admin/users", label: t("users.title") },
          { to: "/admin/audit", label: t("auditLog.title") },
          { to: "/admin/jobs", label: t("failedJobs.title") },
          { to: "/admin/backups", label: t("backups.title") },
          { to: "/admin/settings", label: t("instanceSettings.title") },
        ]}
      >
        <Outlet />
      </SectionLayout>
    </>
  );
}
