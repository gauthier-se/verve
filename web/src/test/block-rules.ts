import { http, HttpResponse } from "msw";

import type { BlockRule, BlockRuleBody } from "@/api/generated";
import { problemResponse } from "@/test/problem";
import { server } from "@/test/server";
import { allSources } from "@/test/sources";

/** The path of the block rules of the current user. */
export const blockRulesPath = "/api/v1/block-rules";

/**
 * A rule created by the user on the weight from a nutrition app, from
 * January 1, 2019 to December 31, 2021 in Paris, created late on November 10
 * in UTC, already November 11 in Paris.
 */
export const weightFromMyFitnessPal: BlockRule = {
  id: 7,
  level: "sourceAndType",
  source: { id: 8, displayName: "MyFitnessPal" },
  type: "body_mass",
  from: "2018-12-31T23:00:00Z",
  to: "2021-12-31T23:00:00Z",
  origin: "manual",
  blocked: 1_284,
  createdAt: "2026-11-10T23:30:00Z",
};

/** A rule created by the user on the heart rate, from January 1, 2026. */
export const heartRateSince2026: BlockRule = {
  id: 6,
  level: "type",
  type: "heart_rate",
  from: "2025-12-31T23:00:00Z",
  origin: "manual",
  blocked: 0,
  createdAt: "2026-11-05T10:00:00Z",
};

/**
 * A rule created by a deletion of the data of Health Auto Export, for all
 * time.
 */
export const healthAutoExportRule: BlockRule = {
  id: 5,
  level: "source",
  source: { id: 5, displayName: "Health Auto Export" },
  origin: "deletion",
  blocked: 12_345,
  createdAt: "2026-11-04T10:00:00Z",
};

/**
 * A rule created by the deletion of an aberrant weigh-in of the scale, at 8
 * AM in Paris.
 */
export const aberrantWeighIn: BlockRule = {
  id: 4,
  level: "record",
  source: { id: 4, displayName: "Withings" },
  record: {
    kind: "sample",
    type: "body_mass",
    start: "2026-11-03T07:00:00Z",
    end: "2026-11-03T07:00:00Z",
    value: 150,
  },
  origin: "deletion",
  blocked: 2,
  createdAt: "2026-11-03T09:00:00Z",
};

/**
 * A rule created by the deletion of a duplicated run of the watch, from 6 PM
 * to 6:45 PM in Paris.
 */
export const duplicatedRun: BlockRule = {
  id: 3,
  level: "record",
  source: { id: 1, displayName: "My watch" },
  record: {
    kind: "workout",
    activity: "running",
    start: "2026-10-12T16:00:00Z",
    end: "2026-10-12T16:45:00Z",
  },
  origin: "deletion",
  blocked: 0,
  createdAt: "2026-10-13T08:00:00Z",
};

/**
 * A rule created by the deletion of a night of sleep of the watch, a
 * category sample from 11:30 PM to 7:15 AM the next day in Paris.
 */
export const nightOfSleep: BlockRule = {
  id: 2,
  level: "record",
  source: { id: 1, displayName: "My watch" },
  record: {
    kind: "sample",
    type: "sleep_analysis",
    start: "2026-10-01T21:30:00Z",
    end: "2026-10-02T05:15:00Z",
  },
  origin: "deletion",
  blocked: 1,
  createdAt: "2026-10-02T08:00:00Z",
};

/**
 * A rule created by the user on the UV exposure, a type that the catalog
 * does not list, until December 31, 2024 in Paris.
 */
export const uvExposureUntil2025: BlockRule = {
  id: 1,
  level: "type",
  type: "uv_exposure",
  to: "2024-12-31T23:00:00Z",
  origin: "manual",
  blocked: 30,
  createdAt: "2026-09-01T10:00:00Z",
};

/** The rules of the user, newest first, as the server lists them. */
export const allBlockRules = [
  weightFromMyFitnessPal,
  heartRateSince2026,
  healthAutoExportRule,
  aberrantWeighIn,
  duplicatedRun,
  nightOfSleep,
  uvExposureUntil2025,
];

interface FakeBlockRulesOptions {
  /** The number of rules of a page. */
  pageSize?: number;
}

/** The time at which the fake creates a rule. */
export const createdAt = "2026-11-11T12:00:00Z";

/** The level of a rule created from `body`. */
function levelOf({ sourceId, type }: BlockRuleBody): BlockRule["level"] {
  if (sourceId !== undefined && type !== undefined) {
    return "sourceAndType";
  }
  return sourceId === undefined ? "type" : "source";
}

/** Tells whether `a` and `b` have the same level, target and time range. */
function sameRule(a: BlockRule, b: BlockRule) {
  return (
    a.level === b.level &&
    a.source?.id === b.source?.id &&
    a.type === b.type &&
    a.from === b.from &&
    a.to === b.to
  );
}

/**
 * Fakes GET, POST and DELETE /api/v1/block-rules with `rules`, whose ids
 * fall from the newest. GET lists them in the order given, by pages of
 * `pageSize` rules: a cursor is the id of the last rule of its page, and the
 * next page holds the rules of smaller ids, as the keyset of the server
 * does, so that a removal does not shift the next pages. POST answers 201 with a manual rule
 * of the body, of id one more than the largest, created at `createdAt`, with
 * its source among `allSources`, which GET then lists first. A rule equal to
 * one listed answers 409 block_rule_exists. DELETE removes a rule, which GET
 * no longer lists, and answers 204, or 404 not_found for a rule that it does
 * not list. Returns the cursors that GET receives, undefined for the first
 * page, the bodies that POST receives and the ids that DELETE receives.
 */
export function fakeBlockRules(
  rules: BlockRule[] = allBlockRules,
  { pageSize = 50 }: FakeBlockRulesOptions = {},
) {
  let listed = rules;
  const cursors: (string | undefined)[] = [];
  const creations: BlockRuleBody[] = [];
  const removedIds: number[] = [];

  server.use(
    http.get(blockRulesPath, ({ request }) => {
      const cursor = new URL(request.url).searchParams.get("cursor");
      cursors.push(cursor ?? undefined);
      if (cursor !== null && !/^\d+$/.test(cursor)) {
        return problemResponse({
          title: "Unprocessable Entity",
          status: 422,
          code: "validation_failed",
        });
      }
      const after = (id: number) => listed.filter((rule) => rule.id < id);
      const items = (cursor === null ? listed : after(Number(cursor))).slice(
        0,
        pageSize,
      );
      const last = items.at(-1);
      const more = last !== undefined && after(last.id).length > 0;
      return HttpResponse.json({
        items,
        ...(more && { nextCursor: String(last.id) }),
      });
    }),
    http.post<never, BlockRuleBody>(blockRulesPath, async ({ request }) => {
      const body = await request.json();
      creations.push(body);
      const source = allSources.find(({ id }) => id === body.sourceId);
      const rule: BlockRule = {
        id: Math.max(0, ...listed.map(({ id }) => id)) + 1,
        level: levelOf(body),
        ...(source !== undefined && {
          source: { id: source.id, displayName: source.displayName },
        }),
        ...(body.type !== undefined && { type: body.type }),
        ...(body.from !== undefined && { from: body.from }),
        ...(body.to !== undefined && { to: body.to }),
        origin: "manual",
        blocked: 0,
        createdAt,
      };
      if (listed.some((other) => sameRule(other, rule))) {
        return problemResponse({
          title: "Conflict",
          status: 409,
          code: "block_rule_exists",
        });
      }
      listed = [rule, ...listed];
      return HttpResponse.json(rule, { status: 201 });
    }),
    http.delete<{ id: string }>(`${blockRulesPath}/:id`, ({ params }) => {
      const id = Number(params.id);
      removedIds.push(id);
      if (!listed.some((rule) => rule.id === id)) {
        return problemResponse({
          title: "Not Found",
          status: 404,
          code: "not_found",
        });
      }
      listed = listed.filter((rule) => rule.id !== id);
      return new HttpResponse(null, { status: 204 });
    }),
  );

  return { cursors, creations, removedIds };
}
