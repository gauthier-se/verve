import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

/**
 * The page of a path that the app does not know, with a link to the home
 * page. A layout shows it in place of its page, and keeps its navigation.
 */
export function NotFound() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-start gap-4">
      <h1 className="font-heading text-2xl font-semibold">
        {t("notFound.title")}
      </h1>
      <p className="text-muted-foreground">{t("notFound.description")}</p>
      <Button asChild variant="outline" size="lg" className="min-h-11 px-4">
        <Link to="/">{t("notFound.home")}</Link>
      </Button>
    </div>
  );
}
