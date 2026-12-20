import { useTranslation } from "react-i18next";

import type { InstanceSettingsGroup } from "@/api/generated";
import { SettingsGroup } from "@/components/instance-settings/settings-group";
import { languageNames } from "@/components/preferences/display-section";
import { PreferenceSelect } from "@/components/preferences/preference-select";
import { isSupportedLanguage, type Language } from "@/i18n/language";

/** The default language of an instance whose admin chose none (FR-14). */
const fallbackLanguage: Language = "en";

interface GeneralGroupProps {
  group: InstanceSettingsGroup;
}

/**
 * The general group of the instance settings: the public URL, which only the
 * environment sets, with the warning `public_url_missing` while it has none,
 * and the default language of the instance, English by default.
 */
export function GeneralGroup({ group }: GeneralGroupProps) {
  const { t } = useTranslation();
  const languages = languageNames(t);

  return (
    <SettingsGroup
      group={group}
      title={t("instanceSettings.general.title")}
      fields={{
        public_url: {
          label: t("instanceSettings.general.publicUrl"),
          unsetWarning: "public_url_missing",
        },
        default_language: {
          label: t("instanceSettings.general.defaultLanguage"),
          format: (value) =>
            isSupportedLanguage(value) ? languages[value] : value,
          codes: ["language_unsupported"],
          control: ({ label, value, onChange, error }) => (
            <PreferenceSelect<Language>
              label={label}
              value={isSupportedLanguage(value) ? value : ""}
              onChange={onChange}
              defaultLabel={languages[fallbackLanguage]}
              options={[
                { value: "en", label: languages.en },
                { value: "fr", label: languages.fr },
              ]}
              error={error}
            />
          ),
        },
      }}
    />
  );
}
