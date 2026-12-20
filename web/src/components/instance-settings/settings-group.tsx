import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import type { ErrorCode } from "@/api/errors";
import type { InstanceSetting, InstanceSettingsGroup } from "@/api/generated";
import type { WarningCode } from "@/components/admin/config-warnings";
import { useAppForm } from "@/components/form/app-form";
import { ReadOnlySetting } from "@/components/instance-settings/read-only-setting";
import { useSaveSettings } from "@/components/instance-settings/use-save-settings";
import { saveErrors } from "@/components/preferences/save-errors";
import { Button } from "@/components/ui/button";

/** What the control of a setting that an admin changes gets. */
export interface SettingControlProps {
  label: string;
  /** The admin value of the setting, or the empty string for its default. */
  value: string;
  onChange: (value: string) => void;
  /** The error that the API answered about the setting. */
  error: string | undefined;
}

/** How a group shows one of its settings. */
export interface SettingField {
  /** The translated name of the setting. */
  label: string;
  /** How a value reads, such as the name of a language. The value itself by default. */
  format?: (value: string) => string;
  /** The status warning that shows next to the setting while it has no value. */
  unsetWarning?: WarningCode;
  /** The code that the API answers about an invalid value of the setting. */
  code?: ErrorCode;
  /**
   * The control that changes the setting. Without one, only the environment
   * sets the setting, which shows read only.
   */
  control?: (props: SettingControlProps) => ReactNode;
}

interface SettingsGroupProps {
  /** The group, as the API answered it. */
  group: InstanceSettingsGroup;
  /** The translated name of the group. */
  title: string;
  /**
   * The fields of the settings of the group, by key. A setting without one,
   * from a newer server, does not show.
   */
  fields: Record<string, SettingField>;
}

/** A setting of the answer with the field that shows it. */
interface ShownSetting {
  setting: InstanceSetting;
  field: SettingField;
}

/**
 * The value of the form for `setting`: its admin value, or the empty string
 * for its default.
 */
function formValue(setting: InstanceSetting): string {
  return setting.origin === "admin" ? (setting.value ?? "") : "";
}

/** Whether the form of a group changes `setting`, which `field` shows. */
function isEditable(setting: InstanceSetting, field: SettingField) {
  return field.control !== undefined && setting.origin !== "environment";
}

/**
 * The settings of a group of the instance settings page, in the order of the
 * API, with its own form, saved with its own button. A setting that the
 * environment sets shows read only with the name of its variable, whatever
 * its field, and so does a setting without a control. Saving sends the
 * settings of the controls, the default as null. An error of the save shows
 * next to the setting whose code the API answered, else next to the first
 * setting that the save sent.
 */
export function SettingsGroup({ group, title, fields }: SettingsGroupProps) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const save = useSaveSettings();
  const shown = group.settings.flatMap((setting): ShownSetting[] => {
    const field = fields[setting.key];
    return field === undefined ? [] : [{ setting, field }];
  });
  // The values as the page loaded them, so that a save keeps the edits.
  const [defaultValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      shown
        .filter(({ setting, field }) => isEditable(setting, field))
        .map(({ setting }) => [setting.key, formValue(setting)]),
    ),
  );
  // The settings that the form changes, as the API answers them now: a
  // setting that the environment sets since the page loaded leaves the form.
  const editable = new Set(
    shown
      .filter(({ setting, field }) => isEditable(setting, field))
      .map(({ setting }) => setting.key),
  );
  const form = useAppForm({
    defaultValues,
    onSubmit: ({ value }) => {
      save.mutate({
        body: Object.fromEntries(
          Object.entries(value)
            .filter(([key]) => editable.has(key))
            .map(([key, entered]) => [key, entered === "" ? null : entered]),
        ),
      });
    },
    // An edited group is no longer the saved one.
    listeners: {
      onChange: () => {
        save.reset();
      },
    },
  });
  const sent = Object.keys(save.variables?.body ?? {});
  const errors = saveErrors(
    save.error,
    Object.fromEntries(
      sent.flatMap((key) => {
        const code = fields[key]?.code;
        return code === undefined ? [] : [[key, code]];
      }),
    ),
    i18n,
  );
  /** The error next to the setting `key`. */
  const errorOf = (key: string) =>
    errors.field(key) ?? (key === sent[0] ? errors.section : undefined);

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h2 id={headingId} className="font-heading text-lg font-medium">
        {title}
      </h2>
      <form
        noValidate
        aria-labelledby={headingId}
        className="flex max-w-xl min-w-0 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        {shown.map(({ setting, field }) => {
          const { control } = field;
          return editable.has(setting.key) && control !== undefined ? (
            <form.Field key={setting.key} name={setting.key}>
              {(formField) =>
                control({
                  label: field.label,
                  value: formField.state.value,
                  onChange: formField.handleChange,
                  error: errorOf(setting.key),
                })
              }
            </form.Field>
          ) : (
            <ReadOnlySetting
              key={setting.key}
              setting={setting}
              label={field.label}
              format={field.format}
              unsetWarning={field.unsetWarning}
            />
          );
        })}
        {save.isSuccess && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("instanceSettings.saved")}
          </p>
        )}
        {editable.size > 0 && (
          <Button
            type="submit"
            size="lg"
            className="min-h-11 self-start"
            disabled={save.isPending}
          >
            {t("instanceSettings.save")}
          </Button>
        )}
      </form>
    </section>
  );
}
