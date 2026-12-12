import { TriangleAlertIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useConfigWarnings } from "@/components/admin/config-warnings";
import { cn } from "@/lib/utils";

/**
 * The mark of an entry of the navigation while the configuration has
 * warnings, named after their number. Nothing while there is none. It reads
 * the status of the instance, which only an admin may read, so only the
 * entries for admins carry it.
 */
export function WarningMark({ className }: { className?: string }) {
  const { t } = useTranslation();
  const count = useConfigWarnings().length;

  if (count === 0) {
    return null;
  }
  return (
    <>
      {/* A space separates the name of the entry from the mark in its name. */}{" "}
      <TriangleAlertIcon
        role="img"
        aria-label={t("nav.adminWarnings", { count })}
        className={cn("size-4 shrink-0 text-destructive", className)}
      />
    </>
  );
}
