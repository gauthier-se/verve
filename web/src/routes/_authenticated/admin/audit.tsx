import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

export const Route = createFileRoute("/_authenticated/admin/audit")({
  component: AuditLog,
});

function AuditLog() {
  const { t } = useTranslation();
  return (
    <h1 className="font-heading text-2xl font-semibold">
      {t("auditLog.title")}
    </h1>
  );
}
