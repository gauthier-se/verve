import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/api/errors";
import {
  getPreferencesOptions,
  getProfileOptions,
} from "@/api/generated/@tanstack/react-query.gen";
import { DisplaySection } from "@/components/preferences/display-section";
import { GoalsSection } from "@/components/preferences/goals-section";
import { HeartRateSection } from "@/components/preferences/heart-rate-section";
import { UnavailableSection } from "@/components/preferences/preferences-section";
import {
  ProfileSection,
  profileSectionId,
} from "@/components/preferences/profile-section";
import { TimeSection } from "@/components/preferences/time-section";

export const Route = createFileRoute("/_authenticated/settings/preferences")({
  component: PreferencesPage,
});

/**
 * The preferences and the profile of the user of the session, in sections
 * that are each saved on their own, so that saving one keeps the edits of
 * another. The sections show once the preferences load and the profile
 * loads or fails, which only the Profile section then says.
 */
function PreferencesPage() {
  const { t, i18n } = useTranslation();
  const preferences = useQuery(getPreferencesOptions());
  const profile = useQuery(getProfileOptions());

  return (
    <div className="flex flex-col gap-8">
      <h1 className="font-heading text-2xl font-semibold">
        {t("preferences.title")}
      </h1>
      {preferences.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(preferences.error, i18n)}
        </p>
      )}
      {preferences.data && !profile.isPending && (
        <>
          {profile.isError ? (
            <UnavailableSection
              id={profileSectionId}
              title={t("preferences.profile.title")}
              error={profile.error}
            />
          ) : (
            <ProfileSection
              preferences={preferences.data}
              profile={profile.data}
            />
          )}
          <DisplaySection preferences={preferences.data} />
          <TimeSection preferences={preferences.data} />
          <HeartRateSection preferences={preferences.data} />
          <GoalsSection preferences={preferences.data} />
        </>
      )}
    </div>
  );
}
