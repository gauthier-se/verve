import { EllipsisIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Source } from "@/api/generated";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface SourceActionsProps {
  source: Source;
}

/** The menu of the actions on `source`. */
export function SourceActions({ source }: SourceActionsProps) {
  const { t } = useTranslation();
  const label = t("sources.actions.label", { name: source.displayName });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-lg"
          className="size-11"
          aria-label={label}
        >
          <EllipsisIcon aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48" />
    </DropdownMenu>
  );
}
