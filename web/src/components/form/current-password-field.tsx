import { withFieldGroup } from "@/components/form/app-form";

/**
 * The field where a user enters the password they have, to log in or to
 * confirm a change of their account. It is required, masked and filled in by
 * password managers as the current password. `fields` maps it to the field of
 * the form, and the form gives its translated text.
 */
export const CurrentPasswordField = withFieldGroup({
  defaultValues: { password: "" },
  props: {
    /** The label of the password. */
    label: "",
    /** The error of an empty password. */
    requiredMessage: "",
  },
  render: function Render({ group, label, requiredMessage }) {
    return (
      <group.AppField
        name="password"
        validators={{
          onChange: ({ value }) => (value === "" ? requiredMessage : undefined),
        }}
      >
        {(field) => (
          <field.TextField
            label={label}
            type="password"
            autoComplete="current-password"
            maxLength={128}
          />
        )}
      </group.AppField>
    );
  },
});
