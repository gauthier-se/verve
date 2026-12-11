import type { TFunction } from "i18next";

import type { Source } from "@/api/generated";

/** What produced the data of a source. */
export type SourceKind = Source["kind"];

/** Every kind of source, in the order that the app lists them. */
export const sourceKinds: SourceKind[] = [
  "watch",
  "phone",
  "scale",
  "ring",
  "app",
  "manual",
  "aggregated",
  "unknown",
];

/** The name of the kind of a source. */
export function kindLabel(t: TFunction, kind: SourceKind) {
  switch (kind) {
    case "watch":
      return t("sources.kinds.watch");
    case "phone":
      return t("sources.kinds.phone");
    case "scale":
      return t("sources.kinds.scale");
    case "ring":
      return t("sources.kinds.ring");
    case "app":
      return t("sources.kinds.app");
    case "manual":
      return t("sources.kinds.manual");
    case "aggregated":
      return t("sources.kinds.aggregated");
    case "unknown":
      return t("sources.kinds.unknown");
  }
}
