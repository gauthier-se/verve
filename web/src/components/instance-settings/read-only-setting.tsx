import { useId } from "react";
import { useTranslation } from "react-i18next";

import type { InstanceSetting } from "@/api/generated";
import {
  ConfigWarningText,
  type WarningCode,
} from "@/components/admin/config-warnings";
import { describedBy } from "@/components/form/described-by";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface ReadOnlySettingProps {
  setting: InstanceSetting;
  /** The translated name of the setting. */
  label: string;
  /** How a value reads, such as the name of a language. The value itself by default. */
  format?: ((value: string) => string) | undefined;
  /** The status warning that shows next to the setting while it has no value. */
  unsetWarning?: WarningCode | undefined;
}

/**
 * A setting that the page does not change, read only: with the name of its
 * variable when the environment sets it, and when it has no value, a field
 * that reads as not set, with `unsetWarning` next to it.
 */
export function ReadOnlySetting({
  setting,
  label,
  format,
  unsetWarning,
}: ReadOnlySettingProps) {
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
  const warning = value === null ? unsetWarning : undefined;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        readOnly
        value={value === null ? "" : (format?.(value) ?? value)}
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
          <ConfigWarningText
            code={warning}
            titleId={warningTitleId}
            actionId={warningActionId}
          />
        </div>
      )}
    </div>
  );
}
