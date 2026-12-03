import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

export const Route = createFileRoute(
  "/_authenticated/settings/health-auto-export",
)({
  component: HealthAutoExport,
});

function HealthAutoExport() {
  const { t } = useTranslation();
  return (
    <h1 className="font-heading text-2xl font-semibold">
      {t("healthAutoExport.title")}
    </h1>
  );
}
