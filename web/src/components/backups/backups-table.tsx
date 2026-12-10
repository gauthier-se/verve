import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import type { Backup } from "@/api/generated";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatBytes, formatDate } from "@/i18n/format";

/**
 * The names of the reasons of a backup. Each key is written out, so that the
 * extraction of the translations finds it.
 */
function reasonLabel(t: TFunction, reason: Backup["reason"]): string {
  switch (reason) {
    case "scheduled":
      return t("backups.reasons.scheduled");
    case "pre-migration":
      return t("backups.reasons.preMigration");
    case "manual":
      return t("backups.reasons.manual");
    case "pre-restore":
      return t("backups.reasons.preRestore");
  }
}

/** The path that downloads the archive of `name`, with the session cookie. */
export function downloadPath(name: string): string {
  return `/api/v1/admin/backups/${encodeURIComponent(name)}/download`;
}

interface BackupsTableProps {
  backups: Backup[];
  /**
   * The timezone of the admin, or of the browser while they have none, in
   * which the dates are shown.
   */
  timeZone: string;
  "aria-labelledby": string;
}

/**
 * The backups of the instance, in the order given, each with its date, its
 * reason, its size and a link that downloads its archive. The download is a
 * plain link, so that the browser streams the archive to disk instead of
 * holding it in memory. The table scrolls on its own when it is wider than
 * the page.
 */
export function BackupsTable({
  backups,
  timeZone,
  "aria-labelledby": labelledBy,
}: BackupsTableProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;

  return (
    <Table aria-labelledby={labelledBy}>
      <TableHeader>
        <TableRow>
          <TableHead>{t("backups.columns.date")}</TableHead>
          <TableHead>{t("backups.columns.reason")}</TableHead>
          <TableHead>{t("backups.columns.size")}</TableHead>
          <TableHead>{t("backups.columns.download")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {backups.map((backup) => {
          const date = formatDate(new Date(backup.createdAt), lng, {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone,
          });
          return (
            <TableRow key={backup.name}>
              <TableCell>
                <time dateTime={backup.createdAt} className="whitespace-nowrap">
                  {date}
                </time>
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {reasonLabel(t, backup.reason)}
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {formatBytes(backup.size, lng)}
              </TableCell>
              <TableCell>
                <a
                  href={downloadPath(backup.name)}
                  download
                  aria-label={t("backups.downloadLabel", { date })}
                  className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline focus-visible:underline"
                >
                  {t("backups.download")}
                </a>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
