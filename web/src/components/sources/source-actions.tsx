import { EllipsisIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Source } from "@/api/generated";
import { ChangeSourceKind } from "@/components/sources/change-source-kind";
import { RenameSource } from "@/components/sources/rename-source";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** The dialog that an action of the menu opens. */
type ActionDialog = "rename" | "kind";

/** The classes of the dialogs, which scroll when taller than the screen. */
const dialogClassName = "max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-md";

interface SourceActionsProps {
  source: Source;
}

/**
 * The menu of the actions on `source`, each behind a dialog: rename it,
 * change its kind. Closing a dialog gives the focus back to the button of
 * the menu.
 */
export function SourceActions({ source }: SourceActionsProps) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<ActionDialog | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = t("sources.actions.label", { name: source.displayName });

  const close = () => {
    setDialog(null);
  };
  const closeOnDismiss = (open: boolean) => {
    if (!open) {
      close();
    }
  };
  const focusTrigger = (event: Event) => {
    event.preventDefault();
    trigger.current?.focus();
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            variant="ghost"
            size="icon-lg"
            className="size-11"
            aria-label={label}
          >
            <EllipsisIcon aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-48">
          <DropdownMenuItem
            className="min-h-11"
            onSelect={() => {
              setDialog("rename");
            }}
          >
            {t("sources.rename.action")}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="min-h-11"
            onSelect={() => {
              setDialog("kind");
            }}
          >
            {t("sources.kind.action")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={dialog === "rename"} onOpenChange={closeOnDismiss}>
        <DialogContent
          className={dialogClassName}
          onCloseAutoFocus={focusTrigger}
        >
          <RenameSource source={source} onDone={close} />
        </DialogContent>
      </Dialog>
      <Dialog open={dialog === "kind"} onOpenChange={closeOnDismiss}>
        <DialogContent
          className={dialogClassName}
          onCloseAutoFocus={focusTrigger}
        >
          <ChangeSourceKind source={source} onDone={close} />
        </DialogContent>
      </Dialog>
    </>
  );
}
