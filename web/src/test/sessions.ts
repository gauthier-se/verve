import { http, HttpResponse } from "msw";

import type { Session } from "@/api/generated";
import { problemResponse } from "@/test/problem";
import { server, unauthorized } from "@/test/server";

/** The path of the sessions of the user of the session. */
export const sessionsPath = "/api/v1/account/sessions";

/** The session of the request: Firefox on a Mac, seen a moment ago. */
export const currentSession: Session = {
  id: "q4Xk2mVt9LwZ8rNb",
  browser: "Firefox",
  device: "Mac",
  clientIp: "192.0.2.20",
  method: "password",
  lastSeenAt: "2026-11-11T11:58:00Z",
  current: true,
};

/** Another session of the user: Safari on an iPhone, seen the day before. */
export const iPhoneSession: Session = {
  id: "Hc7pR3sYw1KdT6vE",
  browser: "Safari",
  device: "iPhone",
  clientIp: "198.51.100.7",
  method: "password",
  lastSeenAt: "2026-11-10T08:30:00Z",
  current: false,
};

/**
 * Another session of the user, whose user agent named no known browser or
 * device, and whose client IP is unknown.
 */
export const unknownSession: Session = {
  id: "Zb5nG8uLq2XjM4aF",
  method: "password",
  lastSeenAt: "2026-10-02T16:05:00Z",
  current: false,
};

/**
 * Fakes the session endpoints of the user of the session, starting with
 * `initial`, most recently seen first, as the server lists them. Revoking a
 * session removes it from the list, and revoking the current one also ends
 * the session of the browser, as the server does. Revoking the other sessions
 * keeps the current one only. Returns the ids of the revocations and the
 * count of the revocations of the other sessions it receives.
 */
export function fakeSessions(initial: Session[] = [currentSession]) {
  let sessions = [...initial];
  const revoked: string[] = [];
  const revokedOthers = { count: 0 };

  server.use(
    http.get(sessionsPath, () => HttpResponse.json({ items: sessions })),
    http.delete<{ id: string }>(`${sessionsPath}/:id`, ({ params }) => {
      const session = sessions.find((candidate) => candidate.id === params.id);
      if (session === undefined) {
        return problemResponse({
          title: "Not Found",
          status: 404,
          code: "not_found",
        });
      }
      revoked.push(session.id);
      sessions = sessions.filter((candidate) => candidate !== session);
      if (session.current) {
        server.use(unauthorized("/api/v1/auth/me"), unauthorized(sessionsPath));
      }
      return new HttpResponse(null, { status: 204 });
    }),
    http.delete(sessionsPath, () => {
      revokedOthers.count++;
      sessions = sessions.filter((session) => session.current);
      return new HttpResponse(null, { status: 204 });
    }),
  );

  return { revoked, revokedOthers };
}
