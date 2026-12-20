import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TriangleAlertIcon } from "lucide-react";
import { Fragment, type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import type { InstanceSetting, InstanceSettingsGroup } from "@/api/generated";
import {
  getAdminSettingsQueryKey,
  updateAdminSettingsMutation,
} from "@/api/generated/@tanstack/react-query.gen";
import { metaQueryOptions } from "@/api/meta";
import { describeConfigWarning } from "@/components/admin/config-warnings";
import { describedBy } from "@/components/form/described-by";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** What the control of a setting that an admin changes gets. */
export interface SettingControlProps {
  label: string;
  /** The admin value of the setting, or the empty string for its default. */
  value: string;
  onChange: (value: string) => void;
}

/** How a group shows one of its settings. */
export interface SettingField {
  /** The translated name of the setting. */
  label: string;
  /**
   * The code of the status warning that shows next to the setting while it
   * has no value, such as `public_url_missing`.
   */
  unsetWarning?: string;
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

/**
 * The mutation that saves instance settings, then writes the settings that
 * the API answers into the cache, and reads the metadata of the server
 * again, which gives the default language of the instance to every page.
 */
function useSaveSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    ...updateAdminSettingsMutation(),
    onSuccess: (settings) => {
      queryClient.setQueryData(getAdminSettingsQueryKey(), settings);
      void queryClient.invalidateQueries({
        queryKey: metaQueryOptions().queryKey,
      });
    },
  });
}

/**
 * The settings of a group of the instance settings page, in the order of the
 * API, with its own form, saved with its own button. A setting without a
 * control shows read only, with the name of its variable when the
 * environment sets it. Saving sends the settings of the controls, the
 * default as null.
 */
export function SettingsGroup({ group, title, fields }: SettingsGroupProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const save = useSaveSettings();
  const shown = group.settings.flatMap((setting): ShownSetting[] => {
    const field = fields[setting.key];
    return field === undefined ? [] : [{ setting, field }];
  });
  // The values as the page loaded them, so that a save keeps the edits.
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      shown
        .filter(({ field }) => field.control !== undefined)
        .map(({ setting }) => [setting.key, formValue(setting)]),
    ),
  );
  const editable = Object.keys(values).length > 0;

  return (
    <section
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
          save.mutate({
            body: Object.fromEntries(
              Object.entries(values).map(([key, value]) => [
                key,
                value === "" ? null : value,
              ]),
            ),
          });
        }}
      >
        {shown.map(({ setting, field }) => {
          const value = values[setting.key];
          if (value !== undefined && field.control !== undefined) {
            return (
              <Fragment key={setting.key}>
                {field.control({
                  label: field.label,
                  value,
                  onChange: (next) => {
                    setValues((current) => ({
                      ...current,
                      [setting.key]: next,
                    }));
                    // An edited group is no longer the saved one.
                    save.reset();
                  },
                })}
              </Fragment>
            );
          }
          return (
            <ReadOnlySetting
              key={setting.key}
              setting={setting}
              field={field}
            />
          );
        })}
        {save.isSuccess && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("instanceSettings.saved")}
          </p>
        )}
        {editable && (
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

interface ReadOnlySettingProps {
  setting: InstanceSetting;
  field: SettingField;
}

/**
 * A setting that the page does not change, read only: with the name of its
 * variable when the environment sets it, and when it has no value, a field
 * that reads as not set with the status warning of the field next to it.
 */
function ReadOnlySetting({ setting, field }: ReadOnlySettingProps) {
  const { t } = useTranslation();
  const id = useId();
  const descriptionId = `${id}-description`;
  const warningTitleId = `${id}-warning-title`;
  const warningActionId = `${id}-warning-action`;
  const { value } = setting;
  const description =
    setting.origin === "environment"
      ? t("instanceSettings.environment", { variable: setting.variable ?? "" })
      : undefined;
  const warning =
    value === null && field.unsetWarning !== undefined
      ? describeConfigWarning(t, field.unsetWarning)
      : undefined;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{field.label}</Label>
      <Input
        id={id}
        readOnly
        value={value ?? ""}
        placeholder={value === null ? t("instanceSettings.notSet") : undefined}
        aria-describedby={describedBy(
          description === undefined ? undefined : descriptionId,
          warning === undefined ? undefined : warningTitleId,
          warning === undefined ? undefined : warningActionId,
        )}
        className="h-11"
      />
      {description !== undefined && (
        <p id={descriptionId} className="text-sm text-muted-foreground">
          {description}
        </p>
      )}
      {warning !== undefined && (
        <div className="flex gap-3 text-sm">
          <TriangleAlertIcon
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-destructive"
          />
          <div className="flex min-w-0 flex-col gap-1">
            <p id={warningTitleId} className="font-medium">
              {warning.title}
            </p>
            <p id={warningActionId} className="text-muted-foreground">
              {warning.action}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
