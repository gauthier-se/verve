import { useTranslation } from "react-i18next";

import { withFieldGroup } from "@/components/form/app-form";

interface TimezoneFieldProps {
  /** A note under the field, which describes it. */
  description?: string | undefined;
  /** The error that the API answered about the timezone. */
  error?: string | undefined;
}

/** The props of the field, none of which it needs. */
const timezoneFieldProps: TimezoneFieldProps = {};

/**
 * The field where a user enters their timezone, an IANA name such as
 * Europe/Paris, which is required. `fields` maps it to the field of the form.
 */
export const TimezoneField = withFieldGroup({
  defaultValues: { timezone: "" },
  props: timezoneFieldProps,
  render: function Render({ group, description, error }) {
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
            description={description}
            error={error}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        )}
      </group.AppField>
    );
  },
});
