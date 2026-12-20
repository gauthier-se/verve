import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { TriangleAlertIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ConfigWarning } from "@/api/generated";
import { getAdminStatusOptions } from "@/api/generated/@tanstack/react-query.gen";

/**
 * The configuration warnings of the instance, from the status that admins
 * read. The admin layout and the navigation share this query, so that the
 * banner and the warning mark read one request. Pass `enabled` false for a
 * member, whose request would only answer 403.
 */
export function useConfigWarnings(enabled = true): ConfigWarning[] {
  const { data } = useQuery({ ...getAdminStatusOptions(), enabled });
  return data?.warnings ?? [];
}

/**
 * The codes of the configuration warnings that the web app knows. A newer
 * server can send others.
 */
export const warningCodes = ["public_url_missing"] as const;

/** The code of a configuration warning that the web app knows. */
export type WarningCode = (typeof warningCodes)[number];

/** What a warning says: what is wrong, then what to do. */
interface WarningText {
  title: string;
  action: string;
}

/**
 * The texts of the known warnings. Each key is written out, so that the
 * extraction of the translations finds it.
 */
function warningTexts(t: TFunction): Record<WarningCode, WarningText> {
  return {
    public_url_missing: {
      title: t("configWarnings.public_url_missing.title"),
      action: t("configWarnings.public_url_missing.action"),
    },
  };
}

function isWarningCode(code: string): code is WarningCode {
  return (warningCodes as readonly string[]).includes(code);
}

/**
 * The texts of the warning of `code`, translated with `t`. A code that the
 * web app does not know, from a newer server, gets a generic text that names
 * it.
 */
export function describeConfigWarning(t: TFunction, code: string): WarningText {
  return isWarningCode(code)
    ? warningTexts(t)[code]
    : {
        title: t("configWarnings.unknown.title", { code }),
        action: t("configWarnings.unknown.action"),
      };
}

/**
 * The configuration warnings of the instance, each translated from its code
 * with what to do, in the order of the server. Nothing while there is none.
 */
export function ConfigWarnings() {
  const { t } = useTranslation();
  const warnings = useConfigWarnings();

  if (warnings.length === 0) {
    return null;
  }

  return (
    <section
      aria-label={t("configWarnings.label")}
      className="mb-6 rounded-xl border border-destructive/50 px-4 py-3 text-sm"
    >
      <ul className="flex flex-col gap-3">
        {warnings.map(({ code }) => (
          <li key={code} className="flex gap-3">
            <ConfigWarningText code={code} />
          </li>
        ))}
      </ul>
    </section>
  );
}

interface ConfigWarningTextProps {
  code: string;
  /** The id of the title, for a control that the warning describes. */
  titleId?: string;
  /** The id of what to do, for a control that the warning describes. */
  actionId?: string;
}

/**
 * The texts of the configuration warning of `code`, translated, after a
 * warning icon: what is wrong, then what to do. Its parent lays them out in
 * a row.
 */
export function ConfigWarningText({
  code,
  titleId,
  actionId,
}: ConfigWarningTextProps) {
  const { t } = useTranslation();
  const { title, action } = describeConfigWarning(t, code);

  return (
    <>
      <TriangleAlertIcon
        aria-hidden
        className="mt-0.5 size-4 shrink-0 text-destructive"
      />
      <div className="flex min-w-0 flex-col gap-1">
        <p id={titleId} className="font-medium">
          {title}
        </p>
        <p id={actionId} className="text-muted-foreground">
          {action}
        </p>
      </div>
    </>
  );
}
