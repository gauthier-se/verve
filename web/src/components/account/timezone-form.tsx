import { useId } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type { CurrentUser } from "@/api/generated";
import { useAppForm } from "@/components/form/app-form";
import { TimezoneField } from "@/components/form/timezone-field";
import { Button } from "@/components/ui/button";
import { browserTimezone, useUpdateSessionTimezone } from "@/lib/timezone";

interface TimezoneFormProps {
  /** The user of the session. */
  user: CurrentUser;
}

/**
 * The timezone of the user of the session, or the one of the browser while
 * they have none, in an editable field. Saving stores it and writes it into
 * the cached user, from which every page, this one included, reads the zone
 * of its dates.
 */
export function TimezoneForm({ user }: TimezoneFormProps) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const noteId = useId();
  const update = useUpdateSessionTimezone();
  const form = useAppForm({
    defaultValues: { timezone: user.timezone ?? browserTimezone() },
    onSubmit: ({ value }) => {
      update.mutate({ body: { timezone: value.timezone } });
    },
    // An edited zone is no longer the saved one.
    listeners: {
      onChange: () => {
        update.reset();
      },
    },
  });

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h2 id={headingId} className="font-heading text-lg font-medium">
        {t("account.timezone.title")}
      </h2>
      <form
        noValidate
        aria-labelledby={headingId}
        aria-describedby={noteId}
        className="flex max-w-sm flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <p id={noteId} className="text-muted-foreground">
          {t("account.timezone.note")}
        </p>
        {update.isSuccess && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("account.timezone.saved")}
          </p>
        )}
        {update.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(update.error, i18n)}
          </p>
        )}
        <TimezoneField form={form} fields={{ timezone: "timezone" }} />
        <Button
          type="submit"
          size="lg"
          className="min-h-11 self-start"
          disabled={update.isPending}
        >
          {t("account.timezone.submit")}
        </Button>
      </form>
    </section>
  );
}
