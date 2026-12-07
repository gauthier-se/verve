import { describe, expect, it } from "vitest";

import {
  auditCategories,
  auditEventTypes,
  describeAuditEventType,
} from "@/components/audit/event-types";
import { initI18n } from "@/i18n";

/** The event types that the constants of the Go package internal/audit define. */
const serverTypes = [
  "auth.login_failed",
  "auth.login_succeeded",
  "auth.logout",
  "auth.password_changed",
  "auth.password_reset_completed",
  "auth.session_revoked",
  "backup.created",
  "backup.downloaded",
  "backup.restored",
  "block_rule.created",
  "block_rule.removed",
  "data.deleted",
  "import.cancelled",
  "import.completed",
  "import.failed",
  "import.started",
  "token.created",
  "token.rejected",
  "token.revoked",
  "user.created",
  "user.deletion_completed",
  "user.deletion_requested",
  "user.disabled",
  "user.enabled",
  "user.invited",
  "user.password_reset",
  "user.password_reset_link_created",
  "user.role_changed",
];

/** The translation function of `lng`. */
async function fixedT(lng: "en" | "fr") {
  const i18n = await initI18n();
  return i18n.getFixedT(lng);
}

describe("audit event types", () => {
  it("given the event types that internal/audit defines, then the web app knows each of them, and no other", () => {
    expect([...auditEventTypes].sort()).toEqual(serverTypes);
  });

  it.each(["en", "fr"] as const)(
    "given every event type that internal/audit defines, then $0 translates it, and its category is the prefix of its type",
    async (lng) => {
      const t = await fixedT(lng);

      const untranslated = serverTypes.filter((type) => {
        const described = describeAuditEventType(t, type);
        return (
          described.label === type ||
          described.label.trim() === "" ||
          described.category !== type.slice(0, type.indexOf("."))
        );
      });

      expect(untranslated).toEqual([]);
    },
  );

  it.each([
    { lng: "en", label: "Failed login" },
    { lng: "fr", label: "Échec de connexion" },
  ] as const)(
    "given auth.login_failed in $lng, then its label is $label",
    async ({ lng, label }) => {
      const t = await fixedT(lng);

      expect(describeAuditEventType(t, "auth.login_failed").label).toBe(label);
    },
  );

  it("given the categories, then they are the prefixes auth, user, token, import, data, block_rule and backup", () => {
    expect([...auditCategories].sort()).toEqual(
      ["auth", "user", "token", "import", "data", "block_rule", "backup"].sort(),
    );
  });

  it("given an event type of each category, then each category has its own icon, shared by its types, and none is the neutral icon", async () => {
    const t = await fixedT("en");
    const neutral = describeAuditEventType(t, "unknown").Icon;

    const iconsByCategory = new Map(
      auditCategories.map((category) => [
        category,
        new Set(
          serverTypes
            .filter((type) => type.startsWith(`${category}.`))
            .map((type) => describeAuditEventType(t, type).Icon),
        ),
      ]),
    );

    for (const [category, icons] of iconsByCategory) {
      expect(icons.size, category).toBe(1);
    }
    const icons = [...iconsByCategory.values()].flatMap((set) => [...set]);
    expect(new Set(icons).size).toBe(auditCategories.length);
    expect(icons).not.toContain(neutral);
  });

  it.each([
    { name: "a new type of a known category", type: "auth.passkey_added" },
    { name: "a type of a new category", type: "plan.created" },
    { name: "a type without a category", type: "maintenance" },
  ])(
    "given $name that the web app does not know, then it shows as is, without category, with the neutral icon",
    async ({ type }) => {
      const t = await fixedT("en");
      const neutral = describeAuditEventType(t, "unknown").Icon;

      expect(describeAuditEventType(t, type)).toEqual({
        category: undefined,
        Icon: neutral,
        label: type,
      });
    },
  );
});
