import { describe, expect, it } from "vitest";

import { jobKindLabel, jobKinds } from "@/components/jobs/job-kinds";
import { initI18n } from "@/i18n";

/** The job kinds that the Go packages of internal register. */
const serverKinds = [
  "account.delete",
  "aggregate.recompute",
  "audit.purge",
  "backup.create",
  "backup.run",
  "cleanup.inbox",
  "cleanup.sessions",
  "cleanup.uploads",
  "data.delete",
  "import.hae",
  "import.native",
  "import.xml",
  "jobs.purge",
  "sources.merge",
];

/** The translation function of `lng`. */
async function fixedT(lng: "en" | "fr") {
  const i18n = await initI18n();
  return i18n.getFixedT(lng);
}

describe("job kinds", () => {
  it("given the job kinds that internal registers, then the web app knows each of them, and no other", () => {
    expect([...jobKinds].sort()).toEqual(serverKinds);
  });

  it.each(["en", "fr"] as const)(
    "given every job kind that internal registers, then $0 translates it, each with its own name",
    async (lng) => {
      const t = await fixedT(lng);

      const labels = serverKinds.map((kind) => jobKindLabel(t, kind));

      expect(
        serverKinds.filter(
          (kind, i) => labels[i] === kind || labels[i]?.trim() === "",
        ),
      ).toEqual([]);
      expect(new Set(labels).size).toBe(serverKinds.length);
    },
  );

  it.each([
    { lng: "en", label: "Scheduled backup" },
    { lng: "fr", label: "Sauvegarde planifiée" },
  ] as const)(
    "given backup.run in $lng, then its label is $label",
    async ({ lng, label }) => {
      const t = await fixedT(lng);

      expect(jobKindLabel(t, "backup.run")).toBe(label);
    },
  );

  it.each(["en", "fr"] as const)(
    "given a kind that a newer server registers, then $0 shows it as is",
    async (lng) => {
      const t = await fixedT(lng);

      expect(jobKindLabel(t, "reports.send")).toBe("reports.send");
    },
  );

  it.each(["en", "fr"] as const)(
    "given a kind that only shares the prefix of a known kind, then $0 shows it as is",
    async (lng) => {
      const t = await fixedT(lng);

      expect(jobKindLabel(t, "backup.verify")).toBe("backup.verify");
      expect(jobKindLabel(t, "import")).toBe("import");
    },
  );
});
