import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import type { CurrentUser } from "@/api/generated";
import { useSavePreferences } from "@/components/preferences/use-save-preferences";
import { Button } from "@/components/ui/button";
import { browserTimezone } from "@/lib/timezone";
import {
  forgetTimezoneMismatch,
  keepPreference,
  offersSwitch,
  readTimezoneMismatch,
  type TimezoneMismatch,
  trackMismatch,
  writeTimezoneMismatch,
} from "@/lib/timezone-mismatch";

interface TimezoneBannerProps {
  /** The user of the session. */
  user: CurrentUser;
}

/**
 * Offers a user whose browser has been in another zone than their timezone
 * for 24 hours, as after travel, to switch to the zone of the browser or to
 * keep their timezone (Edge cases of user-preferences-and-profile.md). The
 * timezone never changes without their choice. A user without a timezone
 * gets the first-login dialog instead. Screen readers announce its message
 * from a live region that stays on the page, as for the import banner, and
 * not its buttons.
 */
export function TimezoneBanner({ user }: TimezoneBannerProps) {
  const { t, i18n } = useTranslation();
  const { offer, keep, forget } = useTimezoneMismatch(user.timezone);
  const save = useSavePreferences();
  const message =
    offer && user.timezone !== null
      ? t("timezoneBanner.message", {
          zone: offer.zone,
          timezone: user.timezone,
        })
      : undefined;

  return (
    <>
      <p aria-live="polite" className="sr-only">
        {message}
      </p>
      {offer && user.timezone !== null && (
        <section
          aria-label={t("timezoneBanner.label")}
          className="mb-6 flex flex-col gap-2 rounded-xl border bg-muted px-4 py-2 text-sm"
        >
          <p>{message}</p>
          {save.isError && (
            <p role="alert" className="text-destructive">
              {errorMessage(save.error, i18n)}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="lg"
              className="min-h-11"
              disabled={save.isPending}
              onClick={() => {
                save.mutate(
                  { body: { timezone: offer.zone } },
                  { onSuccess: forget },
                );
              }}
            >
              {t("timezoneBanner.switch", { zone: offer.zone })}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="min-h-11"
              disabled={save.isPending}
              onClick={keep}
            >
              {t("timezoneBanner.keep", { timezone: user.timezone })}
            </Button>
          </div>
        </section>
      )}
    </>
  );
}

/**
 * Tracks the mismatch between `preference`, the timezone of the user, and the
 * zone of the browser, when the app loads and when the page becomes visible
 * again, and keeps it in local storage. Returns the mismatch while the app
 * offers to switch to it, `keep` to keep the preference rather than switch,
 * and `forget` to remove the mismatch once the user switched.
 */
function useTimezoneMismatch(preference: string | null) {
  const [offer, setOffer] = useState<TimezoneMismatch | null>(null);

  useEffect(() => {
    const check = () => {
      const now = new Date();
      const entry = trackMismatch(
        readTimezoneMismatch(),
        { preference, browser: browserTimezone() },
        now,
      );
      writeTimezoneMismatch(entry);
      setOffer(offersSwitch(entry, now) ? entry : null);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        check();
      }
    };

    check();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [preference]);

  return {
    offer,
    keep: () => {
      if (offer !== null) {
        writeTimezoneMismatch(keepPreference(offer));
        setOffer(null);
      }
    },
    forget: () => {
      forgetTimezoneMismatch();
      setOffer(null);
    },
  };
}
