import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

export const Route = createFileRoute("/_authenticated/admin/jobs")({
  component: FailedJobs,
});

function FailedJobs() {
  const { t } = useTranslation();
  return (
    <h1 className="font-heading text-2xl font-semibold">
      {t("failedJobs.title")}
    </h1>
  );
}
