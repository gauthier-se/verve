import { useTranslation } from "react-i18next";

import type { NavigationEntry } from "@/components/layout/navigation";
import { WarningMark } from "@/components/layout/warning-mark";

/**
 * What the link of an entry shows in the sidebar and in the More menu: its
 * icon, as decoration, its name, and its warning mark when it carries one.
 */
export function EntryContent({ entry }: { entry: NavigationEntry }) {
  const { t } = useTranslation();

  return (
    <>
      <entry.icon aria-hidden />
      {entry.label(t)}
      {entry.warningMark && <WarningMark />}
    </>
  );
}
