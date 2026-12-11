import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { http } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CurrentUser } from "@/api/generated";
import { initI18n } from "@/i18n";
import {
  adminBackupsPath,
  backup,
  backups,
  fakeAdminBackups,
  manualBackup,
  nextRun,
} from "@/test/backups";
import {
  adminJobsPath,
  failedBackup,
  failedWithoutError,
  fakeAdminJobs,
} from "@/test/jobs";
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

/** Moves the focus with Tab until it reaches `target`. */
async function tabTo(user: UserEvent, target: HTMLElement) {
  for (let i = 0; i < 40 && document.activeElement !== target; i++) {
    await user.tab();
  }
  expect(target).toHaveFocus();
}

/** The time of the tests of a manual backup, after the backups of the list. */
const now = new Date("2026-11-11T15:00:00Z");

/** The text that says that a backup is running, in English. */
const running =
  "The backup is running. This page updates once it is in the list.";

/** The manual backup that the request of the tests makes. */
const newBackup = backup("manual", "2026-11-11T15:00:00Z", 220_000_000);

/**
 * Fakes the timers, which advance on their own with real time, so that the
 * page polls when the test advances them.
 */
function useFakePolling() {
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "Date",
    ],
    shouldAdvanceTime: true,
  });
  vi.setSystemTime(now);
  return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
}

/** Advances the fake timers past one poll of 5 seconds. */
async function nextPoll() {
  await act(() => vi.advanceTimersByTimeAsync(5_000));
}

describe("backups page", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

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

  describe("back up now", () => {
    it("given the page, when the admin backs up now, then the app sends POST /api/v1/admin/backups, says that the backup is running and disables the button", async () => {
      const user = useFakePolling();
      const { state } = fakeAdminBackups(backups, { nextRun });
      fakeAdminJobs([]);
      await openBackupsPage();
      await backupRows();

      await user.click(screen.getByRole("button", { name: backUpNow }));

      expect(await screen.findByText(running)).toHaveAttribute(
        "role",
        "status",
      );
      expect(state.created).toHaveLength(1);
      expect(screen.getByRole("button", { name: backUpNow })).toBeDisabled();
    });

    it("given a running backup, then the page fetches the list every 5 seconds until it holds a manual archive created after the request, then shows it, says that it is done and enables the button", async () => {
      const user = useFakePolling();
      const { state, replace } = fakeAdminBackups(backups, { nextRun });
      fakeAdminJobs([]);
      await openBackupsPage();
      await backupRows();
      await user.click(screen.getByRole("button", { name: backUpNow }));
      await screen.findByText(running);
      const listed = state.listed;

      await nextPoll();
      await waitFor(() => {
        expect(state.listed).toBe(listed + 1);
      });
      expect(screen.getByText(running)).toBeInTheDocument();

      replace([newBackup, ...backups]);
      await nextPoll();

      expect(await screen.findByText("The backup is done.")).toHaveAttribute(
        "role",
        "status",
      );
      expect(screen.getByRole("button", { name: backUpNow })).toBeEnabled();
      const [row] = await backupRows();
      if (row === undefined) {
        throw new Error("no row");
      }
      expect(cellTexts(row)).toEqual([
        "Nov 11, 2026, 4:00 PM",
        "Manual",
        "220 MB",
        "Download",
      ]);
      const done = state.listed;
      await nextPoll();
      await nextPoll();
      expect(state.listed).toBe(done);
    });

    it("given a running backup, when the list holds only the manual archives it held at the request and other new archives, then the page keeps waiting", async () => {
      const user = useFakePolling();
      const { state, replace } = fakeAdminBackups(backups, { nextRun });
      fakeAdminJobs([]);
      await openBackupsPage();
      await backupRows();
      await user.click(screen.getByRole("button", { name: backUpNow }));
      await screen.findByText(running);

      replace([backup("scheduled", "2026-11-11T15:00:00Z", 1_000), ...backups]);
      const listed = state.listed;
      await nextPoll();
      await waitFor(() => {
        expect(state.listed).toBe(listed + 1);
      });

      expect(await backupRows()).toHaveLength(5);
      expect(screen.getByText(running)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: backUpNow })).toBeDisabled();
    });

    it("given a browser clock ahead of the server, when the new manual archive appears, then the page says that the backup is done", async () => {
      const user = useFakePolling();
      const { replace } = fakeAdminBackups(backups, { nextRun });
      fakeAdminJobs([]);
      await openBackupsPage();
      await backupRows();
      // The server takes the snapshot at 15:00:00 by its own clock.
      vi.setSystemTime(new Date("2026-11-11T15:00:30Z"));

      await user.click(screen.getByRole("button", { name: backUpNow }));
      await screen.findByText(running);
      replace([newBackup, ...backups]);
      await nextPoll();

      expect(
        await screen.findByText("The backup is done."),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: backUpNow })).toBeEnabled();
    });

    it("given the request fails, then the page says why and the button stays usable", async () => {
      const user = userEvent.setup();
      fakeAdminBackups(backups, { nextRun });
      server.use(
        http.post(adminBackupsPath, () =>
          rejection({ status: 403, code: "forbidden" }),
        ),
      );
      await openBackupsPage();
      await backupRows();

      await user.click(screen.getByRole("button", { name: backUpNow }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "You do not have permission to do this.",
      );
      expect(screen.queryByText(running)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: backUpNow })).toBeEnabled();
    });

    it("given no backup, when the admin backs up now, then the backup appears in place of the empty state", async () => {
      const user = useFakePolling();
      const { replace } = fakeAdminBackups([]);
      fakeAdminJobs([]);
      await openBackupsPage();
      await screen.findByText("No backup yet.");

      await user.click(screen.getByRole("button", { name: backUpNow }));
      await screen.findByText(running);
      replace([newBackup]);
      await nextPoll();

      expect(await backupRows()).toHaveLength(1);
      expect(screen.queryByText("No backup yet.")).not.toBeInTheDocument();
    });
  });

  describe("failed backup", () => {
    it("given the page, then it does not fetch the failed jobs until a backup runs", async () => {
      fakeAdminBackups(backups, { nextRun });
      const { queries } = fakeAdminJobs([]);
      await openBackupsPage();
      await backupRows();

      expect(queries).toEqual([]);
    });

    it("given a running backup, when the job of its jobId appears among the failed jobs, then the page stops waiting, says that the backup failed with the error of the job and links to the failed jobs page", async () => {
      const user = useFakePolling();
      const { state } = fakeAdminBackups(backups, { nextRun, jobId: 42 });
      const { queries } = fakeAdminJobs([]);
      await openBackupsPage();
      await backupRows();
      await user.click(screen.getByRole("button", { name: backUpNow }));
      await screen.findByText(running);
      await waitFor(() => {
        expect(queries).toContainEqual({ status: "failed" });
      });

      fakeAdminJobs([
        {
          ...failedBackup,
          id: 42,
          kind: "backup.create",
          lastError:
            "not enough free space: the backup needs about 4.5 MB, 1.2 MB available in /data/backups",
        },
      ]);
      await nextPoll();

      const alert = await screen.findByRole("alert");
      expect(normalize(alert.textContent)).toContain(
        "The backup failed: not enough free space: the backup needs about 4.5 MB, 1.2 MB available in /data/backups",
      );
      expect(
        within(alert).getByRole("link", { name: "See the failed jobs" }),
      ).toHaveAttribute("href", "/admin/jobs");
      expect(screen.queryByText(running)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: backUpNow })).toBeEnabled();
      const listed = state.listed;
      await nextPoll();
      await nextPoll();
      expect(state.listed).toBe(listed);
    });

    it("given a running backup, when its job fails while another manual archive appears, then the page says that the backup failed", async () => {
      const user = useFakePolling();
      const { replace } = fakeAdminBackups(backups, { nextRun, jobId: 42 });
      fakeAdminJobs([]);
      await openBackupsPage();
      await backupRows();
      await user.click(screen.getByRole("button", { name: backUpNow }));
      await screen.findByText(running);

      replace([newBackup, ...backups]);
      fakeAdminJobs([{ ...failedBackup, id: 42, kind: "backup.create" }]);
      await nextPoll();
      await waitFor(async () => {
        expect(await backupRows()).toHaveLength(5);
      });
      // The failed jobs can answer after the list, up to the next poll.
      await nextPoll();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "The backup failed: write archive: no space left on device",
      );
      expect(screen.queryByText("The backup is done.")).not.toBeInTheDocument();
    });

    /**
     * Starts a backup, then answers the next poll with another manual archive
     * in the list and a failure of the request of the failed jobs, and returns
     * once the list shows the archive.
     */
    async function archiveAppearsWithoutFailedJobs(user: UserEvent) {
      const { replace } = fakeAdminBackups(backups, { nextRun, jobId: 42 });
      fakeAdminJobs([]);
      await openBackupsPage();
      await backupRows();
      await user.click(screen.getByRole("button", { name: backUpNow }));
      await screen.findByText(running);

      replace([newBackup, ...backups]);
      server.use(
        http.get(adminJobsPath, () =>
          rejection({ status: 500, code: "internal" }),
        ),
      );
      await nextPoll();
      await waitFor(async () => {
        expect(await backupRows()).toHaveLength(5);
      });
    }

    it("given a running backup, when another manual archive appears but the failed jobs cannot be read, then the page keeps waiting until it reads them, and says that the backup failed once they hold its job", async () => {
      const user = useFakePolling();
      await archiveAppearsWithoutFailedJobs(user);

      expect(screen.getByText(running)).toBeInTheDocument();
      expect(screen.queryByText("The backup is done.")).not.toBeInTheDocument();

      fakeAdminJobs([{ ...failedBackup, id: 42, kind: "backup.create" }]);
      await nextPoll();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "The backup failed: write archive: no space left on device",
      );
      expect(screen.queryByText("The backup is done.")).not.toBeInTheDocument();
    });

    it("given a running backup, when another manual archive appears but the failed jobs cannot be read, then the page says that the backup is done once it reads them without its job", async () => {
      const user = useFakePolling();
      await archiveAppearsWithoutFailedJobs(user);

      expect(screen.getByText(running)).toBeInTheDocument();

      fakeAdminJobs([]);
      await nextPoll();

      expect(
        await screen.findByText("The backup is done."),
      ).toBeInTheDocument();
      expect(screen.queryByText(running)).not.toBeInTheDocument();
    });

    it("given a running backup, when its job fails without an error, then the page says that the backup failed", async () => {
      const user = useFakePolling();
      fakeAdminBackups(backups, { nextRun, jobId: 42 });
      fakeAdminJobs([]);
      await openBackupsPage();
      await backupRows();
      await user.click(screen.getByRole("button", { name: backUpNow }));
      await screen.findByText(running);

      fakeAdminJobs([{ ...failedWithoutError, id: 42, kind: "backup.create" }]);
      await nextPoll();

      const alert = await screen.findByRole("alert");
      expect(within(alert).getByText("The backup failed.")).toBeInTheDocument();
      expect(
        within(alert).getByRole("link", { name: "See the failed jobs" }),
      ).toBeInTheDocument();
    });

    it("given a running backup, when another job fails, then the page keeps waiting", async () => {
      const user = useFakePolling();
      fakeAdminBackups(backups, { nextRun, jobId: 42 });
      const { queries } = fakeAdminJobs([failedBackup]);
      await openBackupsPage();
      await backupRows();
      await user.click(screen.getByRole("button", { name: backUpNow }));
      await screen.findByText(running);

      await nextPoll();
      await waitFor(() => {
        expect(queries.length).toBeGreaterThanOrEqual(2);
      });

      expect(screen.getByText(running)).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  describe("keyboard", () => {
    it("given the page, when the admin backs up now with the keyboard, then the app sends the request", async () => {
      const user = useFakePolling();
      const { state } = fakeAdminBackups(backups, { nextRun });
      fakeAdminJobs([]);
      await openBackupsPage();
      await backupRows();

      await tabTo(user, screen.getByRole("button", { name: backUpNow }));
      await user.keyboard("{Enter}");

      expect(await screen.findByText(running)).toBeInTheDocument();
      expect(state.created).toHaveLength(1);
    });

    it("given backups, then the download links and the guides are reachable with the keyboard", async () => {
      const user = userEvent.setup();
      fakeAdminBackups([manualBackup], { nextRun });
      await openBackupsPage();
      await backupRows();

      await tabTo(
        user,
        screen.getByRole("link", { name: "Off-site copies with Docker" }),
      );
      await tabTo(
        user,
        screen.getByRole("link", { name: "Off-site copies with the binary" }),
      );
      await tabTo(
        user,
        screen.getByRole("link", { name: /^Download the backup of/ }),
      );
    });
  });

  describe("translation", () => {
    const languages = [
      {
        lng: "en",
        title: "Backups",
        description:
          "The backups of the database, newest first. Verve makes one on a schedule, before every migration and when you ask for it.",
        responsibility:
          "Copying the backups off-site is up to you: Verve keeps them in its data directory only, on the same disk as the database.",
        secretKey:
          "An archive holds the secret key of the instance, which decrypts its stored secrets: keep it as safe as a password.",
        guides: [
          "Off-site copies with Docker",
          "Off-site copies with the binary",
        ],
        nextRun: "Next scheduled backup: Nov 12, 2026, 3:00 AM",
        scheduleOff: "Scheduled backups are off.",
        columns: ["Date", "Reason", "Size", "Download"],
        rows: [
          ["Nov 11, 2026, 3:03 PM", "Manual", "219.8 MB", "Download"],
          ["Nov 11, 2026, 3:00 AM", "Scheduled", "218.4 MB", "Download"],
          [
            "Nov 10, 2026, 10:30 AM",
            "Before a migration",
            "1.3 MB",
            "Download",
          ],
          ["Nov 9, 2026, 7:45 PM", "Before a restore", "512 bytes", "Download"],
        ],
        download: "Download the backup of Nov 11, 2026, 3:03 PM",
        backUpNow: "Back up now",
        running:
          "The backup is running. This page updates once it is in the list.",
        done: "The backup is done.",
        failed: "The backup failed: write archive: no space left on device",
        seeFailedJobs: "See the failed jobs",
        empty: "No backup yet.",
      },
      {
        lng: "fr",
        title: "Sauvegardes",
        description:
          "Les sauvegardes de la base de données, des plus récentes aux plus anciennes. Verve en fait une selon un planning, avant chaque migration et à votre demande.",
        responsibility:
          "Copier les sauvegardes hors site est à votre charge : Verve les garde uniquement dans son répertoire de données, sur le même disque que la base.",
        secretKey:
          "Une archive contient la clé secrète de l'instance, qui déchiffre ses secrets enregistrés : gardez-la aussi précieusement qu'un mot de passe.",
        guides: [
          "Copies hors site avec Docker",
          "Copies hors site avec le binaire",
        ],
        nextRun: "Prochaine sauvegarde planifiée : 12 nov. 2026, 03:00",
        scheduleOff: "Les sauvegardes planifiées sont désactivées.",
        columns: ["Date", "Motif", "Taille", "Téléchargement"],
        rows: [
          ["11 nov. 2026, 15:03", "Manuelle", "219,8 Mo", "Télécharger"],
          ["11 nov. 2026, 03:00", "Planifiée", "218,4 Mo", "Télécharger"],
          [
            "10 nov. 2026, 10:30",
            "Avant une migration",
            "1,3 Mo",
            "Télécharger",
          ],
          [
            "9 nov. 2026, 19:45",
            "Avant une restauration",
            "512 octets",
            "Télécharger",
          ],
        ],
        download: "Télécharger la sauvegarde du 11 nov. 2026, 15:03",
        backUpNow: "Sauvegarder maintenant",
        running:
          "La sauvegarde est en cours. Cette page se met à jour dès qu'elle apparaît dans la liste.",
        done: "La sauvegarde est terminée.",
        failed:
          "La sauvegarde a échoué : write archive: no space left on device",
        seeFailedJobs: "Voir les tâches en échec",
        empty: "Aucune sauvegarde pour l'instant.",
      },
    ];

    /** Opens the backups page in `lng`. */
    async function openTranslatedPage(lng: string, heading: string) {
      const i18n = await initI18n();
      await i18n.changeLanguage(lng);
      return openBackupsPage({ heading });
    }

    it.each(languages)(
      "given the app in $lng, then the page, its reminder, its schedule, its table, the reasons, the dates and the sizes are translated",
      async (language) => {
        fakeAdminBackups(backups, { nextRun });
        await openTranslatedPage(language.lng, language.title);

        expect(screen.getByText(language.description)).toBeInTheDocument();
        expect(screen.getByText(language.responsibility)).toBeInTheDocument();
        expect(screen.getByText(language.secretKey)).toBeInTheDocument();
        for (const guide of language.guides) {
          expect(screen.getByRole("link", { name: guide })).toBeInTheDocument();
        }
        const table = await screen.findByRole("table", {
          name: language.title,
        });
        expect(
          within(table)
            .getAllByRole("columnheader")
            .map((header) => normalize(header.textContent)),
        ).toEqual(language.columns);
        expect((await backupRows(language.title)).map(cellTexts)).toEqual(
          language.rows,
        );
        expect(
          within(table).getByRole("link", { name: language.download }),
        ).toBeInTheDocument();
        const schedule = screen.getByRole("time", {
          name: (_name, element) =>
            element.getAttribute("datetime") === nextRun,
        });
        expect(normalize(schedule.parentElement?.textContent ?? "")).toBe(
          language.nextRun,
        );
      },
    );

    it.each(languages)(
      "given the app in $lng, no backup and no schedule, then the page says so in $lng",
      async ({ lng, title, empty, scheduleOff, backUpNow }) => {
        fakeAdminBackups([]);
        await openTranslatedPage(lng, title);

        expect(await screen.findByText(empty)).toBeInTheDocument();
        expect(screen.getByText(scheduleOff)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: backUpNow })).toBeEnabled();
      },
    );

    it.each(languages)(
      "given the app in $lng, when a backup runs then ends, then the page says so in $lng",
      async ({ lng, title, backUpNow, running, done }) => {
        const user = useFakePolling();
        const { replace } = fakeAdminBackups(backups, { nextRun });
        fakeAdminJobs([]);
        await openTranslatedPage(lng, title);
        await backupRows(title);

        await user.click(screen.getByRole("button", { name: backUpNow }));
        expect(await screen.findByText(running)).toBeInTheDocument();
        replace([newBackup, ...backups]);
        await nextPoll();

        expect(await screen.findByText(done)).toBeInTheDocument();
      },
    );

    it.each(languages)(
      "given the app in $lng, when a backup fails, then the page says so in $lng with the error of the job as is",
      async ({ lng, title, backUpNow, running, failed, seeFailedJobs }) => {
        const user = useFakePolling();
        fakeAdminBackups(backups, { nextRun, jobId: 42 });
        fakeAdminJobs([]);
        await openTranslatedPage(lng, title);
        await backupRows(title);

        await user.click(screen.getByRole("button", { name: backUpNow }));
        await screen.findByText(running);
        fakeAdminJobs([{ ...failedBackup, id: 42, kind: "backup.create" }]);
        await nextPoll();

        const alert = await screen.findByRole("alert");
        expect(normalize(alert.textContent)).toContain(failed);
        expect(
          within(alert).getByRole("link", { name: seeFailedJobs }),
        ).toBeInTheDocument();
      },
    );
  });
});
