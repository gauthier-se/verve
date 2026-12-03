import { useTranslation } from "react-i18next";

import { withFieldGroup } from "@/components/form/app-form";

/**
 * The field where a user enters their timezone, an IANA name such as
 * Europe/Paris, which is required. `fields` maps it to the field of the form.
 */
export const TimezoneField = withFieldGroup({
  defaultValues: { timezone: "" },
  render: function Render({ group }) {
    const { t } = useTranslation();

    return (
      <group.AppField
        name="timezone"
        validators={{
          onChange: ({ value }) =>
            value === "" ? t("timezone.required") : undefined,
        }}
      >
        {(field) => (
          <field.TextField
            label={t("timezone.label")}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        )}
      </group.AppField>
    );
  },
});
