import { screen, within } from "@testing-library/react";
import { http } from "msw";
import { describe, expect, it } from "vitest";

import type { CurrentUser } from "@/api/generated";
import {
  adminBackupsPath,
  backup,
  backups,
  fakeAdminBackups,
  manualBackup,
  nextRun,
} from "@/test/backups";
import { rejection } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { admin, fakeAuth, server } from "@/test/server";

/** The title of the page in English. */
const title = "Backups";

/** The text of the button that queues a manual backup, in English. */
const backUpNow = "Back up now";

/** Opens the backups page for `account`, once it shows its heading, `heading`. */
async function openBackupsPage({
  account = admin,
  heading = title,
}: { account?: CurrentUser; heading?: string } = {}) {
  server.use(...fakeAuth({ user: account, signedIn: true }));
  const rendered = renderRoute("/admin/backups");
  await screen.findByRole("heading", { level: 1, name: heading });
  return rendered;
}

/** `text` with each run of whitespace, no-break spaces included, as a space. */
function normalize(text: string | null) {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/** The rows of the table of backups named `name`, without its header. */
async function backupRows(name = title) {
  const table = await screen.findByRole("table", { name });
  return within(table).getAllByRole("row").slice(1);
}

/** The texts of the cells of `row`, in the order of the columns. */
function cellTexts(row: HTMLElement) {
  return within(row)
    .getAllByRole("cell")
    .map((cell) => normalize(cell.textContent));
}

describe("backups page", () => {
  describe("list", () => {
    it("given backups, then the table lists the backups of GET /api/v1/admin/backups in the order of the API, newest first, with their date in the timezone of the admin, their translated reason and their size", async () => {
      fakeAdminBackups(backups, { nextRun });
      await openBackupsPage();

      const table = await screen.findByRole("table", { name: title });
      expect(
        within(table)
          .getAllByRole("columnheader")
          .map((header) => normalize(header.textContent)),
      ).toEqual(["Date", "Reason", "Size", "Download"]);
      expect((await backupRows()).map(cellTexts)).toEqual([
        ["Nov 11, 2026, 3:03 PM", "Manual", "219.8 MB", "Download"],
        ["Nov 11, 2026, 3:00 AM", "Scheduled", "218.4 MB", "Download"],
        ["Nov 10, 2026, 10:30 AM", "Before a migration", "1.3 MB", "Download"],
        ["Nov 9, 2026, 7:45 PM", "Before a restore", "512 bytes", "Download"],
      ]);
    });

    it("given backups, then the dates are machine-readable", async () => {
      fakeAdminBackups([manualBackup]);
      await openBackupsPage();

      const [row] = await backupRows();
      if (row === undefined) {
        throw new Error("no row");
      }
      expect(within(row).getByRole("time")).toHaveAttribute(
        "datetime",
        manualBackup.createdAt,
      );
    });

    it("given an admin in another timezone, then the dates are in their timezone, not in the one of the browser", async () => {
      fakeAdminBackups([manualBackup]);
      await openBackupsPage({
        account: { ...admin, timezone: "America/New_York" },
      });

      const [row] = await backupRows();
      if (row === undefined) {
        throw new Error("no row");
      }
      expect(cellTexts(row)[0]).toBe("Nov 11, 2026, 9:03 AM");
    });

    it("given backups, then each one has a download link to its archive, named after its date", async () => {
      fakeAdminBackups(backups);
      await openBackupsPage();

      const links = within(
        await screen.findByRole("table", { name: title }),
      ).getAllByRole("link");
      expect(
        links.map((link) => [
          link.getAttribute("aria-label") ?? link.textContent,
          link.getAttribute("href"),
        ]),
      ).toEqual([
        [
          "Download the backup of Nov 11, 2026, 3:03 PM",
          "/api/v1/admin/backups/verve-0.4.0-20261111T140305Z-manual.tar.zst/download",
        ],
        [
          "Download the backup of Nov 11, 2026, 3:00 AM",
          "/api/v1/admin/backups/verve-0.4.0-20261111T020000Z-scheduled.tar.zst/download",
        ],
        [
          "Download the backup of Nov 10, 2026, 10:30 AM",
          "/api/v1/admin/backups/verve-0.4.0-20261110T093000Z-pre-migration.tar.zst/download",
        ],
        [
          "Download the backup of Nov 9, 2026, 7:45 PM",
          "/api/v1/admin/backups/verve-0.4.0-20261109T184500Z-pre-restore.tar.zst/download",
        ],
      ]);
    });

    it("given a backup whose name holds a character to encode, then its download link encodes it", async () => {
      fakeAdminBackups([
        {
          ...manualBackup,
          name: "verve-0.4.0+dev-20261111T140305Z-manual.tar.zst",
        },
      ]);
      await openBackupsPage();

      expect(
        await screen.findByRole("link", { name: /^Download the backup of/ }),
      ).toHaveAttribute(
        "href",
        "/api/v1/admin/backups/verve-0.4.0%2Bdev-20261111T140305Z-manual.tar.zst/download",
      );
    });

    it("given the backups cannot be loaded, then the page says so", async () => {
      server.use(
        http.get(adminBackupsPath, () =>
          rejection({ status: 403, code: "forbidden" }),
        ),
      );
      await openBackupsPage();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "You do not have permission to do this.",
      );
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });
  });

  describe("schedule", () => {
    it("given scheduled backups, then the page shows their next run in the timezone of the admin", async () => {
      fakeAdminBackups(backups, { nextRun });
      await openBackupsPage();

      const schedule = await screen.findByText(/^Next scheduled backup:/);
      expect(normalize(schedule.textContent)).toBe(
        "Next scheduled backup: Nov 12, 2026, 3:00 AM",
      );
      expect(within(schedule).getByRole("time")).toHaveAttribute(
        "datetime",
        nextRun,
      );
    });

    it("given no nextRun, then the page says that scheduled backups are off", async () => {
      fakeAdminBackups(backups);
      await openBackupsPage();

      expect(
        await screen.findByText("Scheduled backups are off."),
      ).toBeInTheDocument();
      expect(
        screen.queryByText(/^Next scheduled backup:/),
      ).not.toBeInTheDocument();
    });
  });

  describe("off-site copies", () => {
    it("given the page, then it reminds that off-site copies are the responsibility of the admin and that an archive holds the secret key, and links to the off-site copies parts of the deployment guides", async () => {
      fakeAdminBackups(backups, { nextRun });
      await openBackupsPage();

      expect(
        screen.getByText(
          "Copying the backups off-site is up to you: Verve keeps them in its data directory only, on the same disk as the database.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          "An archive holds the secret key of the instance, which decrypts its stored secrets: keep it as safe as a password.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Off-site copies with Docker" }),
      ).toHaveAttribute(
        "href",
        "https://github.com/gauthier-se/verve/blob/main/docs/deployment/docker.md#off-site-copies",
      );
      expect(
        screen.getByRole("link", { name: "Off-site copies with the binary" }),
      ).toHaveAttribute(
        "href",
        "https://github.com/gauthier-se/verve/blob/main/docs/deployment/binary.md#off-site-copies",
      );
    });
  });

  describe("no backup", () => {
    it("given no backup, then the page says so instead of the table and offers to back up now", async () => {
      fakeAdminBackups([]);
      await openBackupsPage();

      expect(await screen.findByText("No backup yet.")).toBeInTheDocument();
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: backUpNow })).toBeEnabled();
    });

    it("given only a backup, then the page shows it instead of saying that there is none", async () => {
      fakeAdminBackups([backup("scheduled", "2026-11-11T02:00:00Z", 1_000)]);
      await openBackupsPage();

      expect(await backupRows()).toHaveLength(1);
      expect(screen.queryByText("No backup yet.")).not.toBeInTheDocument();
    });
  });
});
