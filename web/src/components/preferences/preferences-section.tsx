import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

interface PreferencesSectionProps {
  /** The id of the section, which links can point to. */
  id?: string;
  title: string;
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
  id,
  title,
  onSubmit,
  saving,
  saved,
  error,
  children,
}: PreferencesSectionProps) {
  const { t } = useTranslation();
  const headingId = useId();

  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className="flex scroll-mt-4 flex-col gap-4"
    >
      <h2 id={headingId} className="font-heading text-lg font-medium">
        {title}
      </h2>
      <form
        noValidate
        aria-labelledby={headingId}
        className="flex max-w-xl min-w-0 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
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
