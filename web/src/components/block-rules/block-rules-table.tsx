import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { type RefObject, useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { BlockRule } from "@/api/generated";
import {
  formatDay,
  levelLabel,
  type MetricsByKey,
  originLabel,
  periodText,
  ruleName,
  type RuleTarget,
  ruleTarget,
} from "@/components/block-rules/rule-texts";
import { RemoveBlockRule } from "@/components/block-rules/remove-block-rule";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatNumber } from "@/i18n/format";

/** A row of the table: a rule, with what it matches. */
interface RuleRow {
  rule: BlockRule;
  /** What the rule matches, as a title and its details. */
  target: RuleTarget;
  /** What the rule matches, in one line, which names its remove action. */
  name: string;
}

const features = tableFeatures({});
const columnHelper = createColumnHelper<typeof features, RuleRow>();

interface BlockRulesTableProps {
  /** The rules of the user, in the order of the rows. */
  rules: BlockRule[];
  /** The metric types, which name the types and give their units. */
  metrics: MetricsByKey;
  /** The timezone of the user, in which the dates are shown. */
  timeZone: string | null;
  /** Takes the focus once a rule is removed, which leaves the table. */
  focusAfterRemoval: RefObject<HTMLElement | null>;
  "aria-labelledby": string;
}

/**
 * The block rules of the user, in the order given: the level of each, what
 * it matches, its time range, its origin, the number of records it blocked,
 * its creation date and its remove action. The table scrolls on its own when
 * it is wider than the page.
 */
export function BlockRulesTable({
  rules,
  metrics,
  timeZone,
  focusAfterRemoval,
  "aria-labelledby": labelledBy,
}: BlockRulesTableProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const rows = useMemo(
    () =>
      rules.map((rule): RuleRow => ({
        rule,
        target: ruleTarget(t, i18n, rule, metrics, timeZone),
        name: ruleName(t, i18n, rule, metrics, timeZone),
      })),
    [t, i18n, rules, metrics, timeZone],
  );

  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.accessor(({ rule }) => rule.level, {
          id: "level",
          header: () => t("blockRules.columns.level"),
          cell: ({ getValue }) => levelLabel(t, getValue()),
        }),
        columnHelper.accessor(({ target }) => target, {
          id: "target",
          header: () => t("blockRules.columns.target"),
          cell: ({ getValue }) => {
            const { title, details } = getValue();
            return (
              <div className="flex min-w-48 flex-col gap-1 whitespace-normal">
                <span className="font-medium break-words">{title}</span>
                {details.map((detail) => (
                  <span
                    key={detail}
                    className="break-words text-muted-foreground"
                  >
                    {detail}
                  </span>
                ))}
              </div>
            );
          },
        }),
        columnHelper.accessor(({ rule }) => rule, {
          id: "period",
          header: () => t("blockRules.columns.period"),
          cell: ({ getValue }) => periodText(t, getValue(), lng, timeZone),
        }),
        columnHelper.accessor(({ rule }) => rule.origin, {
          id: "origin",
          header: () => t("blockRules.columns.origin"),
          cell: ({ getValue }) => originLabel(t, getValue()),
        }),
        columnHelper.accessor(({ rule }) => rule.blocked, {
          id: "blocked",
          header: () => t("blockRules.columns.blocked"),
          cell: ({ getValue }) => formatNumber(getValue(), lng),
        }),
        columnHelper.accessor(({ rule }) => rule.createdAt, {
          id: "createdAt",
          header: () => t("blockRules.columns.created"),
          cell: ({ getValue }) => formatDay(getValue(), lng, timeZone),
        }),
        columnHelper.display({
          id: "actions",
          header: () => t("blockRules.columns.actions"),
          cell: ({ row }) => (
            <RemoveBlockRule
              id={row.original.rule.id}
              name={row.original.name}
              focusAfterRemoval={focusAfterRemoval}
            />
          ),
        }),
      ]),
    [t, lng, timeZone, focusAfterRemoval],
  );

  const table = useTable({
    features,
    columns,
    data: rows,
    getRowId: ({ rule }) => String(rule.id),
  });

  return (
    <Table aria-labelledby={labelledBy}>
      <TableHeader>
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id}>
            {group.headers.map((header) => (
              <TableHead key={header.id}>
                {header.isPlaceholder ? null : (
                  <table.FlexRender header={header} />
                )}
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map((row) => (
          <TableRow key={row.id}>
            {row.getAllCells().map((cell) => (
              <TableCell key={cell.id} className="align-top">
                <table.FlexRender cell={cell} />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
