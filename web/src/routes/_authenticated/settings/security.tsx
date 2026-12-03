import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

export const Route = createFileRoute("/_authenticated/settings/security")({
  component: SecurityActivity,
});

function SecurityActivity() {
  const { t } = useTranslation();
  return (
    <h1 className="font-heading text-2xl font-semibold">
      {t("securityActivity.title")}
    </h1>
  );
}
