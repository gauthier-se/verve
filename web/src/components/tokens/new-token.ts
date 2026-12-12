import type { TFunction } from "i18next";

import type { ApiToken } from "@/api/generated";

export type Scope = ApiToken["scopes"][number];

/** Every scope, in the order the creation lists and sends them. */
export const allScopes: Scope[] = ["ingest", "read"];

/** The scopes of the presets that choose them. */
export const presetScopes = {
  /** Sends data, never reads it. */
  healthAutoExport: ["ingest"],
  readOnly: ["read"],
} satisfies Record<string, Scope[]>;

/** The longest name of a token, in characters. */
const maxNameLength = 64;

/**
 * The translated error of the name of a new token, or undefined for a valid
 * name: not empty and at most 64 characters once trimmed.
 */
export function tokenNameError(t: TFunction, name: string) {
  const trimmed = name.trim();
  if (trimmed === "") {
    return t("tokens.create.nameRequired");
  }
  // The server counts characters, not UTF-16 code units.
  return Array.from(trimmed).length > maxNameLength
    ? t("tokens.create.nameTooLong", { max: maxNameLength })
    : undefined;
}
