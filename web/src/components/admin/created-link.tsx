import { CopyField } from "@/components/copy-field";
import { Button } from "@/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface CreatedLinkProps {
  title: string;
  description: string;
  /**
   * The link as the API answered it, once: a URL, or a path when the server
   * has no public URL.
   */
  link: string;
  /** The label of the field of the link. */
  label: string;
  /** The text of the button that copies the link. */
  copyLabel: string;
  /** The text of the button that closes the dialog. */
  doneLabel: string;
  onDone: () => void;
}

/**
 * The content of a dialog that shows a link just created, once, with a
 * button that copies it, as an invitation or a password reset link. A link
 * given as a path gets the origin of the page in front.
 */
export function CreatedLink({
  title,
  description,
  link,
  label,
  copyLabel,
  doneLabel,
  onDone,
}: CreatedLinkProps) {
  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <CopyField
        label={label}
        value={new URL(link, window.location.origin).href}
        copyLabel={copyLabel}
        autoFocus
      />
      <DialogFooter>
        <Button size="lg" className="min-h-11" onClick={onDone}>
          {doneLabel}
        </Button>
      </DialogFooter>
    </div>
  );
}
