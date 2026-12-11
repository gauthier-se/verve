import { useTranslation } from "react-i18next";

import type { BlockRule } from "@/api/generated";
import {
  levelLabel,
  type MetricsByKey,
  originLabel,
  periodText,
  ruleTarget,
} from "@/components/block-rules/rule-texts";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate, formatNumber } from "@/i18n/format";

interface BlockRulesTableProps {
  /** The rules of the user, in the order of the rows. */
  rules: BlockRule[];
  /** The metric types, which name the types and give their units. */
  metrics: MetricsByKey;
  /** The timezone of the user, in which the dates are shown. */
  timeZone: string | null;
  "aria-labelledby": string;
}

/**
 * The block rules of the user, in the order given: the level of each, what
 * it matches, its time range, its origin, the number of records it blocked
 * and its creation date. The table scrolls on its own when it is wider than
 * the page.
 */
export function BlockRulesTable({
  rules,
  metrics,
  timeZone,
  "aria-labelledby": labelledBy,
}: BlockRulesTableProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;

  return (
    <Table aria-labelledby={labelledBy}>
      <TableHeader>
        <TableRow>
          <TableHead>{t("blockRules.columns.level")}</TableHead>
          <TableHead>{t("blockRules.columns.target")}</TableHead>
          <TableHead>{t("blockRules.columns.period")}</TableHead>
          <TableHead>{t("blockRules.columns.origin")}</TableHead>
          <TableHead>{t("blockRules.columns.blocked")}</TableHead>
          <TableHead>{t("blockRules.columns.created")}</TableHead>
          <TableHead>{t("blockRules.columns.actions")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rules.map((rule) => {
          const target = ruleTarget(t, i18n, rule, metrics, timeZone);
          return (
            <TableRow key={rule.id}>
              <TableCell className="align-top">
                {levelLabel(t, rule.level)}
              </TableCell>
              <TableCell className="align-top">
                <div className="flex min-w-48 flex-col gap-1 whitespace-normal">
                  <span className="font-medium break-words">
                    {target.title}
                  </span>
                  {target.details.map((detail) => (
                    <span
                      key={detail}
                      className="break-words text-muted-foreground"
                    >
                      {detail}
                    </span>
                  ))}
                </div>
              </TableCell>
              <TableCell className="align-top">
                {periodText(t, rule, lng, timeZone)}
              </TableCell>
              <TableCell className="align-top">
                {originLabel(t, rule.origin)}
              </TableCell>
              <TableCell className="align-top">
                {formatNumber(rule.blocked, lng)}
              </TableCell>
              <TableCell className="align-top">
                {formatDate(new Date(rule.createdAt), lng, {
                  dateStyle: "medium",
                  timeZone: timeZone ?? undefined,
                })}
              </TableCell>
              <TableCell className="align-top">
                <Button variant="outline" size="lg" className="min-h-11">
                  {t("blockRules.remove.action")}
                </Button>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
