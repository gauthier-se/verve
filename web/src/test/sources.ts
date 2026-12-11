import { http, HttpResponse } from "msw";

import type {
  DataDeletionBody,
  DeletionCounts,
  DeletionPreview,
  MergeSourcesInputBody,
  Source,
  UpdateSourceInputBody,
} from "@/api/generated";
import { problemResponse } from "@/test/problem";
import { server } from "@/test/server";

/** The path of the sources of the current user. */
export const sourcesPath = "/api/v1/sources";

/** The path of the deletions of data of the current user. */
export const dataDeletionPath = "/api/v1/data/delete";

/** The path of the previews of a deletion of data. */
export const deletionPreviewPath = "/api/v1/data/delete/preview";

/**
 * A watch renamed by its user, first seen long ago, last seen on the morning
 * of November 11 in Paris.
 */
export const myWatch: Source = {
  id: 1,
  displayName: "My watch",
  name: "Alex's Apple Watch",
  deviceModel: "Watch",
  kind: "watch",
  kindSetByUser: false,
  firstSeenAt: "2024-03-02T08:00:00Z",
  lastSeenAt: "2026-11-11T07:00:00Z",
  sampleCount: 4_812_345,
  mergedInto: null,
};

/**
 * A phone under the name it was received with, first seen on December 31 in
 * UTC, already January 1 in Paris, and last seen on November 10 in UTC,
 * already November 11 in Paris.
 */
export const alexPhone: Source = {
  id: 2,
  displayName: "Alex's iPhone",
  name: "Alex's iPhone",
  deviceModel: "iPhone",
  kind: "phone",
  kindSetByUser: false,
  firstSeenAt: "2023-12-31T23:30:00Z",
  lastSeenAt: "2026-11-10T23:30:00Z",
  sampleCount: 1_250_000,
  mergedInto: null,
};

/** The Health app of the phone, whose name is its display name. */
export const healthApp: Source = {
  id: 3,
  displayName: "Health",
  name: "Health",
  deviceModel: "iPhone",
  kind: "manual",
  kindSetByUser: false,
  firstSeenAt: "2025-06-01T10:00:00Z",
  lastSeenAt: "2026-10-20T10:00:00Z",
  sampleCount: 42,
  mergedInto: null,
};

/**
 * A scale known by its name only, first seen 3 days before the time of the
 * tests, whose kind its user set.
 */
export const scale: Source = {
  id: 4,
  displayName: "Withings",
  name: "Withings",
  deviceModel: "",
  kind: "scale",
  kindSetByUser: true,
  firstSeenAt: "2026-11-08T09:00:00Z",
  lastSeenAt: "2026-11-11T06:30:00Z",
  sampleCount: 12,
  mergedInto: null,
};

/**
 * The synthetic source of Health Auto Export, first seen 8 days before the
 * time of the tests, without samples.
 */
export const autoExport: Source = {
  id: 5,
  displayName: "Health Auto Export",
  name: "Health Auto Export",
  deviceModel: "",
  kind: "aggregated",
  kindSetByUser: false,
  firstSeenAt: "2026-11-03T11:00:00Z",
  lastSeenAt: "2026-11-11T05:00:00Z",
  sampleCount: 0,
  mergedInto: null,
};

/** The sources of the user, sorted by id, as the server lists them. */
export const allSources = [myWatch, alexPhone, healthApp, scale, autoExport];

/**
 * The watch of `myWatch` under the name it had before its user renamed the
 * device, which is the same watch.
 */
export const oldWatch: Source = {
  id: 7,
  displayName: "Alex's old watch",
  name: "Alex's old watch",
  deviceModel: "Watch",
  kind: "watch",
  kindSetByUser: false,
  firstSeenAt: "2022-09-20T08:00:00Z",
  lastSeenAt: "2024-03-01T21:00:00Z",
  sampleCount: 2_104_211,
  mergedInto: null,
};

/**
 * A nutrition app that recorded samples and workouts from late 2018 in UTC,
 * already 2019 in Paris, to the end of 2021.
 */
export const myFitnessPal: Source = {
  id: 8,
  displayName: "MyFitnessPal",
  name: "MyFitnessPal",
  deviceModel: "",
  kind: "app",
  kindSetByUser: false,
  firstSeenAt: "2018-12-31T23:30:00Z",
  lastSeenAt: "2021-12-31T22:30:00Z",
  sampleCount: 1_284,
  mergedInto: null,
};

/** What deleting the data of `myFitnessPal` would remove. */
export const myFitnessPalPreview: DeletionPreview = {
  samples: 1_284,
  workouts: 3,
  period: { start: "2018-12-31T23:30:00Z", end: "2021-12-31T22:30:00Z" },
};

/** The sources that GET /api/v1/sources lists, which a test can change. */
export interface ListedSources {
  /** The sources that the next request gets. */
  current: () => Source[];
  /** Answers the next requests with `sources`. */
  replace: (sources: Source[]) => void;
}

/**
 * Fakes GET /api/v1/sources with `sources`, in the order given, until a test
 * replaces them.
 */
export function fakeSources(sources: Source[] = allSources): ListedSources {
  let listed = sources;
  server.use(http.get(sourcesPath, () => HttpResponse.json({ items: listed })));
  return {
    current: () => listed,
    replace: (next) => {
      listed = next;
    },
  };
}

/**
 * Fakes POST /api/v1/sources/merge: it answers 202 without body, and the
 * sources of `listed` that the merge names then show it in progress into its
 * target. Returns the merges it receives.
 */
export function fakeSourceMerges(listed: ListedSources) {
  const merges: MergeSourcesInputBody[] = [];

  server.use(
    http.post<never, MergeSourcesInputBody>(
      `${sourcesPath}/merge`,
      async ({ request }) => {
        const body = await request.json();
        merges.push(body);
        const merged = new Set(body.sourceIds);
        listed.replace(
          listed
            .current()
            .map((source) =>
              merged.has(source.id)
                ? { ...source, mergedInto: body.targetId }
                : source,
            ),
        );
        return new HttpResponse(null, { status: 202 });
      },
    ),
  );

  return { merges };
}

/** A change of a source that the app sent. */
export interface SourceUpdate {
  id: number;
  body: UpdateSourceInputBody;
}

/**
 * Fakes PATCH /api/v1/sources/{id} for `sources`: it answers 200 with the
 * source and its new display name or kind, the kind then set by the user. A
 * display name of 0 or more than 64 characters answers 422
 * validation_failed, and an unknown source 404 not_found. The sources of the
 * list do not change, as when another page answered them before. Returns the
 * changes it receives.
 */
export function fakeSourceUpdates(sources: Source[] = allSources) {
  const updates: SourceUpdate[] = [];

  server.use(
    http.patch<{ id: string }, UpdateSourceInputBody>(
      `${sourcesPath}/:id`,
      async ({ params, request }) => {
        const body = await request.json();
        updates.push({ id: Number(params.id), body });
        const source = sources.find(({ id }) => String(id) === params.id);
        if (source === undefined) {
          return problemResponse({
            title: "Not Found",
            status: 404,
            code: "not_found",
          });
        }
        const { displayName, kind } = body;
        const length =
          displayName === undefined ? 1 : Array.from(displayName).length;
        if (length === 0 || length > 64) {
          return problemResponse({
            title: "Unprocessable Entity",
            status: 422,
            code: "validation_failed",
          });
        }
        return HttpResponse.json({
          ...source,
          ...(displayName !== undefined && { displayName }),
          ...(kind !== undefined && { kind, kindSetByUser: true }),
        });
      },
    ),
  );

  return { updates };
}

/**
 * Fakes POST /api/v1/data/delete/preview: it answers 200 with `preview`,
 * whatever the scope. Returns the scopes it receives.
 */
export function fakeDeletionPreview(preview: DeletionPreview) {
  const previews: DataDeletionBody[] = [];

  server.use(
    http.post<never, DataDeletionBody>(
      deletionPreviewPath,
      async ({ request }) => {
        previews.push(await request.json());
        return HttpResponse.json(preview);
      },
    ),
  );

  return { previews };
}

/**
 * Fakes POST /api/v1/data/delete for the scope of a source: it answers 202
 * with `counts`, and the source of the scope in `listed` then has no
 * samples left, as once its job ran. Returns the deletions it receives.
 */
export function fakeDataDeletions(
  listed: ListedSources,
  counts: DeletionCounts = { samples: 0, workouts: 0 },
) {
  const deletions: DataDeletionBody[] = [];

  server.use(
    http.post<never, DataDeletionBody>(
      dataDeletionPath,
      async ({ request }) => {
        const body = await request.json();
        deletions.push(body);
        listed.replace(
          listed
            .current()
            .map((source) =>
              source.id === body.sourceId
                ? { ...source, sampleCount: 0 }
                : source,
            ),
        );
        return HttpResponse.json(counts, { status: 202 });
      },
    ),
  );

  return { deletions };
}
