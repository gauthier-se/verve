import { TriangleAlertIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

interface WarningMarkProps {
  /** The number of configuration warnings. */
  count: number;
  className?: string;
}

/**
 * The mark of an entry of the navigation while the configuration has
 * warnings, named after their number. Nothing while there is none.
 */
export function WarningMark({ count, className }: WarningMarkProps) {
  const { t } = useTranslation();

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
