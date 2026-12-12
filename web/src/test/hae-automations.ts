import { http, HttpResponse } from "msw";

import type { HaeAutomation } from "@/api/generated";
import { problemResponse } from "@/test/problem";
import { server } from "@/test/server";

/** The path of the Health Auto Export automations of the user. */
export const automationsPath = "/api/v1/ingest/health-auto-export/automations";

/** The hourly automation of the metrics, which brought data at its last run. */
export const metricsAutomation: HaeAutomation = {
  id: "6C1F2B9E-4D3A-4E8B-9F7C-1A2B3C4D5E6F",
  name: "Verve metrics",
  lastRequestAt: "2026-11-11T10:00:00Z",
  lastCompletedAt: "2026-11-11T10:00:05Z",
  lastDataAt: "2026-11-11T10:00:05Z",
};

/** The daily automation of sleep, whose last run brought no data. */
export const sleepAutomation: HaeAutomation = {
  id: "0F9E8D7C-6B5A-4948-8776-655443322110",
  name: "Verve sleep",
  lastRequestAt: "2026-11-11T08:15:00Z",
  lastCompletedAt: "2026-11-11T08:15:02Z",
  lastDataAt: "2026-11-10T08:15:04Z",
};

/** The daily automation of events, which never brought data. */
export const eventsAutomation: HaeAutomation = {
  id: "A1B2C3D4-E5F6-4711-8899-AABBCCDDEEFF",
  name: "Verve events",
  lastRequestAt: "2026-11-10T19:00:00Z",
  lastCompletedAt: "2026-11-10T19:00:01Z",
};

/** The automations of the tests, newest request first, as the server lists them. */
export const allAutomations = [
  metricsAutomation,
  sleepAutomation,
  eventsAutomation,
];

/**
 * Fakes the automation endpoints of the user of the session, starting with
 * `initial`, newest request first, as the server lists them. Forgetting an
 * automation removes it from the list, and an id that the list does not have
 * answers 404. Returns the ids of the automations it forgot, the count of the
 * lists it answered, and `replace`, which changes the list that the next
 * requests get, as new requests of the app would.
 */
export function fakeAutomations(initial: HaeAutomation[] = allAutomations) {
  let automations = [...initial];
  const forgotten: string[] = [];
  const lists = { count: 0 };

  server.use(
    http.get(automationsPath, () => {
      lists.count++;
      return HttpResponse.json({ items: automations });
    }),
    http.delete<{ id: string }>(`${automationsPath}/:id`, ({ params }) => {
      const automation = automations.find(
        (candidate) => candidate.id === params.id,
      );
      if (automation === undefined) {
        return problemResponse({
          title: "Not Found",
          status: 404,
          code: "not_found",
        });
      }
      forgotten.push(automation.id);
      automations = automations.filter((candidate) => candidate !== automation);
      return new HttpResponse(null, { status: 204 });
    }),
  );

  return {
    forgotten,
    lists,
    replace: (next: HaeAutomation[]) => {
      automations = [...next];
    },
  };
}
