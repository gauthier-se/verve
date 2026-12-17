import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

interface PreferencesSectionProps {
  title: string;
  /** A note on the section, which describes its form. */
  note?: string;
  /** Submits the form of the section. */
  onSubmit: () => void;
  /** Whether the save is running, which disables the button. */
  saving: boolean;
  /** The message that says the section is saved, while it is. */
  saved: string | undefined;
  /** The message of an error that no field of the section shows. */
  error: string | undefined;
  /** The fields of the section. */
  children: ReactNode;
}

/**
 * A section of the preferences page: its heading, and its own form, saved
 * with its own button, which says once it is saved or why it was not.
 */
export function PreferencesSection({
  title,
  note,
  onSubmit,
  saving,
  saved,
  error,
  children,
}: PreferencesSectionProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const noteId = useId();

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h2 id={headingId} className="font-heading text-lg font-medium">
        {title}
      </h2>
      <form
        noValidate
        aria-labelledby={headingId}
        aria-describedby={note === undefined ? undefined : noteId}
        className="flex max-w-xl min-w-0 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        {note !== undefined && (
          <p id={noteId} className="text-muted-foreground">
            {note}
          </p>
        )}
        {children}
        {saved !== undefined && (
          <p role="status" className="text-sm text-muted-foreground">
            {saved}
          </p>
        )}
        {error !== undefined && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button
          type="submit"
          size="lg"
          className="min-h-11 self-start"
          disabled={saving}
        >
          {t("preferences.save")}
        </Button>
      </form>
    </section>
  );
}
