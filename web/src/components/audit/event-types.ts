import type { TFunction } from "i18next";
import {
  BanIcon,
  CircleDashedIcon,
  DatabaseBackupIcon,
  KeyRoundIcon,
  LogInIcon,
  type LucideIcon,
  SettingsIcon,
  Trash2Icon,
  UploadIcon,
  UserCogIcon,
} from "lucide-react";

/** The categories of the audit events: the prefix of a type, before its dot. */
export const auditCategories = [
  "auth",
  "user",
  "token",
  "import",
  "data",
  "block_rule",
  "backup",
  "instance",
] as const;

export type AuditCategory = (typeof auditCategories)[number];

/**
 * The audit event types that the web app knows: those of the Go package
 * internal/audit. A newer server can send others.
 */
export const auditEventTypes = [
  "auth.login_succeeded",
  "auth.login_failed",
  "auth.logout",
  "auth.password_changed",
  "auth.password_reset_completed",
  "auth.session_revoked",
  "user.created",
  "user.invited",
  "user.disabled",
  "user.enabled",
  "user.role_changed",
  "user.password_reset",
  "user.password_reset_link_created",
  "user.deletion_requested",
  "user.deletion_completed",
  "token.created",
  "token.revoked",
  "token.rejected",
  "import.started",
  "import.completed",
  "import.failed",
  "import.cancelled",
  "data.deleted",
  "block_rule.created",
  "block_rule.removed",
  "backup.created",
  "backup.downloaded",
  "backup.restored",
  "instance.settings_changed",
] as const satisfies readonly `${AuditCategory}.${string}`[];

export type AuditEventType = (typeof auditEventTypes)[number];

const categoryIcons: Record<AuditCategory, LucideIcon> = {
  auth: LogInIcon,
  user: UserCogIcon,
  token: KeyRoundIcon,
  import: UploadIcon,
  data: Trash2Icon,
  block_rule: BanIcon,
  backup: DatabaseBackupIcon,
  instance: SettingsIcon,
};

/** The icon of an event type that the web app does not know. */
const unknownTypeIcon = CircleDashedIcon;

/** The names of the categories, each key written out for the extraction. */
function categoryLabels(t: TFunction): Record<AuditCategory, string> {
  return {
    auth: t("auditEvents.categories.auth"),
    user: t("auditEvents.categories.user"),
    token: t("auditEvents.categories.token"),
    import: t("auditEvents.categories.import"),
    data: t("auditEvents.categories.data"),
    block_rule: t("auditEvents.categories.block_rule"),
    backup: t("auditEvents.categories.backup"),
    instance: t("auditEvents.categories.instance"),
  };
}

/**
 * The types whose event, without actor, comes from someone unknown rather
 * than from the system: whoever sent the login or the API token.
 */
const unknownSenderTypes: ReadonlySet<AuditEventType> = new Set([
  "auth.login_failed",
  "token.rejected",
]);

/**
 * The names of the known event types. Each key is written out, so that the
 * extraction of the translations finds it.
 */
function typeLabels(t: TFunction): Record<AuditEventType, string> {
  return {
    "auth.login_succeeded": t("auditEvents.types.auth.login_succeeded"),
    "auth.login_failed": t("auditEvents.types.auth.login_failed"),
    "auth.logout": t("auditEvents.types.auth.logout"),
    "auth.password_changed": t("auditEvents.types.auth.password_changed"),
    "auth.password_reset_completed": t(
      "auditEvents.types.auth.password_reset_completed",
    ),
    "auth.session_revoked": t("auditEvents.types.auth.session_revoked"),
    "user.created": t("auditEvents.types.user.created"),
    "user.invited": t("auditEvents.types.user.invited"),
    "user.disabled": t("auditEvents.types.user.disabled"),
    "user.enabled": t("auditEvents.types.user.enabled"),
    "user.role_changed": t("auditEvents.types.user.role_changed"),
    "user.password_reset": t("auditEvents.types.user.password_reset"),
    "user.password_reset_link_created": t(
      "auditEvents.types.user.password_reset_link_created",
    ),
    "user.deletion_requested": t("auditEvents.types.user.deletion_requested"),
    "user.deletion_completed": t("auditEvents.types.user.deletion_completed"),
    "token.created": t("auditEvents.types.token.created"),
    "token.revoked": t("auditEvents.types.token.revoked"),
    "token.rejected": t("auditEvents.types.token.rejected"),
    "import.started": t("auditEvents.types.import.started"),
    "import.completed": t("auditEvents.types.import.completed"),
    "import.failed": t("auditEvents.types.import.failed"),
    "import.cancelled": t("auditEvents.types.import.cancelled"),
    "data.deleted": t("auditEvents.types.data.deleted"),
    "block_rule.created": t("auditEvents.types.block_rule.created"),
    "block_rule.removed": t("auditEvents.types.block_rule.removed"),
    "backup.created": t("auditEvents.types.backup.created"),
    "backup.downloaded": t("auditEvents.types.backup.downloaded"),
    "backup.restored": t("auditEvents.types.backup.restored"),
    "instance.settings_changed": t(
      "auditEvents.types.instance.settings_changed",
    ),
  };
}

function isAuditEventType(type: string): type is AuditEventType {
  return (auditEventTypes as readonly string[]).includes(type);
}

function isAuditCategory(prefix: string): prefix is AuditCategory {
  return (auditCategories as readonly string[]).includes(prefix);
}

/** How an audit event type shows: its category, the icon of it and its name. */
export interface AuditEventTypeDescription {
  /** The prefix of the type, undefined for a type that the web app does not know. */
  category: AuditCategory | undefined;
  /** The name of the category, which labels its icon. */
  categoryLabel: string;
  Icon: LucideIcon;
  label: string;
  /**
   * Whether an event of the type without actor comes from an unknown sender,
   * such as a failed login, rather than from the system.
   */
  unknownSender: boolean;
}

/**
 * Describes the audit event type `type`, named with `t`. A type that the web
 * app does not know, from a newer server, has no category, the neutral icon,
 * and its name as is.
 */
export function describeAuditEventType(
  t: TFunction,
  type: string,
): AuditEventTypeDescription {
  const prefix = type.slice(0, type.indexOf("."));
  if (!isAuditEventType(type) || !isAuditCategory(prefix)) {
    return {
      category: undefined,
      categoryLabel: t("auditEvents.categories.other"),
      Icon: unknownTypeIcon,
      label: type,
      unknownSender: false,
    };
  }
  return {
    category: prefix,
    categoryLabel: categoryLabels(t)[prefix],
    Icon: categoryIcons[prefix],
    label: typeLabels(t)[type],
    unknownSender: unknownSenderTypes.has(type),
  };
}

/** A category of audit events, with the types of it that the web app knows. */
export interface AuditEventTypeGroup {
  category: AuditCategory;
  /** The name of the category. */
  label: string;
  types: { type: AuditEventType; label: string }[];
}

/**
 * The event types that the web app knows, named with `t` and grouped by
 * category, in the order of `auditCategories`, then of `auditEventTypes`.
 */
export function groupAuditEventTypes(t: TFunction): AuditEventTypeGroup[] {
  const categories = categoryLabels(t);
  const types = typeLabels(t);
  return auditCategories.map((category) => ({
    category,
    label: categories[category],
    types: auditEventTypes
      .filter((type) => type.startsWith(`${category}.`))
      .map((type) => ({ type, label: types[type] })),
  }));
}
