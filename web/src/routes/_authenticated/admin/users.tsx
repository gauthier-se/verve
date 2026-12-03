import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

export const Route = createFileRoute("/_authenticated/admin/users")({
  component: Users,
});

function Users() {
  const { t } = useTranslation();
  return (
    <h1 className="font-heading text-2xl font-semibold">{t("users.title")}</h1>
  );
}
