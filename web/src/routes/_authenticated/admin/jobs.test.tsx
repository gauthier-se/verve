import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";

import type { CurrentUser } from "@/api/generated";
import {
  adminJobsPath,
  failedBackup,
  failedJobs,
  failedXmlImport,
  fakeAdminJobs,
} from "@/test/jobs";
import { rejection } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { admin, fakeAuth, server } from "@/test/server";

/** The title of the page in English. */
const title = "Failed jobs";

/** The text of the button that loads the next page, in English. */
const more = "Show more jobs";

/** Opens the failed jobs page for `account`, once it shows its heading, `heading`. */
async function openJobsPage({
  account = admin,
  heading = title,
}: { account?: CurrentUser; heading?: string } = {}) {
  server.use(...fakeAuth({ user: account, signedIn: true }));
  const rendered = renderRoute("/admin/jobs");
  await screen.findByRole("heading", { level: 1, name: heading });
  return rendered;
}

/** `text` with each run of whitespace, no-break spaces included, as a space. */
function normalize(text: string | null) {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/** The rows of the table of jobs named `name`, without its header. */
async function jobRows(name = title) {
  const table = await screen.findByRole("table", { name });
  return within(table).getAllByRole("row").slice(1);
}

/** The texts of the cells of `row`, in the order of the columns. */
function cellTexts(row: HTMLElement) {
  return within(row)
    .getAllByRole("cell")
    .map((cell) => normalize(cell.textContent));
}

/** The kinds of the rows of the table, in their order. */
async function kinds() {
  return (await jobRows()).map((row) => cellTexts(row)[0]);
}

describe("failed jobs page", () => {
  describe("table", () => {
    it("given failed jobs, then the table lists the jobs of GET /api/v1/admin/jobs?status=failed in the order of the API, newest first, with a column for the kind, the attempts, the creation, the end and the last error", async () => {
      const { queries } = fakeAdminJobs(failedJobs);
      await openJobsPage();

      const table = await screen.findByRole("table", { name: title });
      expect(
        within(table)
          .getAllByRole("columnheader")
          .map((header) => header.textContent),
      ).toEqual(["Kind", "Attempts", "Created", "Ended", "Last error"]);
      expect(await kinds()).toEqual([
        "Scheduled backup",
        "Import of an Apple Health export",
        "Aggregate recompute",
        "reports.send",
        "Import file cleanup",
      ]);
      expect(queries).toEqual([{ status: "failed" }]);
    });

    it("given failed jobs, then each row shows its kind, its attempts, its creation and end times in the timezone of the admin, and its last error as is", async () => {
      fakeAdminJobs(failedJobs);
      await openJobsPage();

      expect((await jobRows()).map(cellTexts)).toEqual([
        [
          "Scheduled backup",
          "1",
          "Nov 10, 2026, 3:00 AM",
          "Nov 10, 2026, 3:00 AM",
          "write archive: no space left on device",
        ],
        [
          "Import of an Apple Health export",
          "3",
          "Nov 9, 2026, 6:00 PM",
          "Nov 9, 2026, 6:20 PM",
          "parse export: unexpected EOF",
        ],
        [
          "Aggregate recompute",
          "1",
          "Nov 8, 2026, 8:00 AM",
          "Nov 8, 2026, 8:00 AM",
          "unknown job kind",
        ],
        [
          "reports.send",
          "5",
          "Nov 7, 2026, 1:00 PM",
          "Nov 7, 2026, 1:05 PM",
          "handler panicked",
        ],
        [
          "Import file cleanup",
          "0",
          "Nov 6, 2026, 4:00 AM",
          "Nov 6, 2026, 4:00 AM",
          "",
        ],
      ]);
    });

    it("given failed jobs, then the times are machine-readable", async () => {
      fakeAdminJobs([failedXmlImport]);
      await openJobsPage();

      const [row] = await jobRows();
      if (row === undefined) {
        throw new Error("no row");
      }
      expect(
        within(row)
          .getAllByRole("time")
          .map((time) => time.getAttribute("datetime")),
      ).toEqual([failedXmlImport.createdAt, failedXmlImport.finishedAt]);
    });

    it("given an admin in another timezone, then the times are in their timezone, not in the one of the browser", async () => {
      fakeAdminJobs([failedXmlImport]);
      await openJobsPage({
        account: { ...admin, timezone: "America/New_York" },
      });

      const [row] = await jobRows();
      if (row === undefined) {
        throw new Error("no row");
      }
      expect(cellTexts(row).slice(2, 4)).toEqual([
        "Nov 9, 2026, 12:00 PM",
        "Nov 9, 2026, 12:20 PM",
      ]);
    });

    it("given the jobs cannot be loaded, then the page says so", async () => {
      server.use(
        http.get(adminJobsPath, () =>
          rejection({ status: 403, code: "forbidden" }),
        ),
      );
      await openJobsPage();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "You do not have permission to do this.",
      );
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });
  });

  describe("pagination", () => {
    it("given more jobs than a page, when the admin asks for more, then the next page loads from nextCursor and its jobs follow the first ones", async () => {
      const user = userEvent.setup();
      const { queries } = fakeAdminJobs(failedJobs, { pageSize: 2 });
      await openJobsPage();
      expect(await kinds()).toEqual([
        "Scheduled backup",
        "Import of an Apple Health export",
      ]);

      await user.click(screen.getByRole("button", { name: more }));

      await waitFor(async () => {
        expect(await kinds()).toEqual([
          "Scheduled backup",
          "Import of an Apple Health export",
          "Aggregate recompute",
          "reports.send",
        ]);
      });
      expect(queries).toEqual([
        { status: "failed" },
        { status: "failed", cursor: "2" },
      ]);
      expect(screen.getByRole("button", { name: more })).toBeInTheDocument();
    });

    it("given the last page loaded, then the page offers no more", async () => {
      const user = userEvent.setup();
      fakeAdminJobs(failedJobs, { pageSize: 3 });
      await openJobsPage();
      expect(await jobRows()).toHaveLength(3);

      await user.click(screen.getByRole("button", { name: more }));

      await waitFor(async () => {
        expect(await jobRows()).toHaveLength(5);
      });
      expect(
        screen.queryByRole("button", { name: more }),
      ).not.toBeInTheDocument();
    });

    it("given jobs that fit in one page, then the page offers no more", async () => {
      fakeAdminJobs([failedBackup]);
      await openJobsPage();

      expect(await jobRows()).toHaveLength(1);
      expect(
        screen.queryByRole("button", { name: more }),
      ).not.toBeInTheDocument();
    });
  });

  describe("no failed job", () => {
    it("given no failed job, then the page says that no job failed instead of the table", async () => {
      fakeAdminJobs([]);
      await openJobsPage();

      expect(await screen.findByText("No job failed.")).toBeInTheDocument();
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });

    it("given only jobs of another status, then the page says that no job failed", async () => {
      fakeAdminJobs([{ ...failedBackup, status: "completed" }]);
      await openJobsPage();

      expect(await screen.findByText("No job failed.")).toBeInTheDocument();
    });
  });
});
