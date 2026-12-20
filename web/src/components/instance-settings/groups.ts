import type { ComponentType } from "react";

import type { InstanceSettingsGroup } from "@/api/generated";
import { GeneralGroup } from "@/components/instance-settings/general-group";

/**
 * The groups of the instance settings page that the app knows, by the key of
 * the API, each showing its settings with `SettingsGroup`. A group of a later
 * feature adds its component here. A group that a newer server sends and the
 * app does not know does not show.
 */
export const settingsGroups: Readonly<
  Record<string, ComponentType<{ group: InstanceSettingsGroup }>>
> = {
  general: GeneralGroup,
};
