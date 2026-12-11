import { EllipsisIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Source } from "@/api/generated";
import { ChangeSourceKind } from "@/components/sources/change-source-kind";
import { DeleteSourceData } from "@/components/sources/delete-source-data";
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
type ActionDialog = "rename" | "kind" | "delete";

interface SourceActionsProps {
  source: Source;
  /** Whether the data of the source can be deleted. */
  canDeleteData: boolean;
  /** The timezone of the user, in which the dialogs show dates. */
  timeZone: string | null;
  /**
   * Called once the API queued the deletion of the data of the source:
   * `removesData` tells whether it removes records, or only blocks it.
   */
  onDeleted: (source: Source, removesData: boolean) => void;
}

/**
 * The menu of the actions on `source`, each behind a dialog: rename it,
 * change its kind, delete its data when `canDeleteData`. Closing a dialog
 * gives the focus back to the button of the menu.
 */
export function SourceActions({
  source,
  canDeleteData,
  timeZone,
  onDeleted,
}: SourceActionsProps) {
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
  const actionDialog = (action: ActionDialog, content: ReactNode) => (
    <Dialog open={dialog === action} onOpenChange={closeOnDismiss}>
      <DialogContent
        className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-md"
        onCloseAutoFocus={focusTrigger}
      >
        {content}
      </DialogContent>
    </Dialog>
  );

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
          {canDeleteData && (
            <DropdownMenuItem
              variant="destructive"
              className="min-h-11"
              onSelect={() => {
                setDialog("delete");
              }}
            >
              {t("sources.delete.action")}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {actionDialog("rename", <RenameSource source={source} onDone={close} />)}
      {actionDialog(
        "kind",
        <ChangeSourceKind source={source} onDone={close} />,
      )}
      {actionDialog(
        "delete",
        <DeleteSourceData
          source={source}
          timeZone={timeZone}
          onDone={(removesData) => {
            close();
            onDeleted(source, removesData);
          }}
        />,
      )}
    </>
  );
}
