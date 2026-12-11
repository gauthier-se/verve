import { onTestFinished } from "vitest";

import { server } from "@/test/server";

/**
 * Records the path of every request that starts until the end of the test,
 * in order. The handlers answer them as before.
 */
export function recordRequests() {
  const paths: string[] = [];
  const onRequest = ({ request }: { request: Request }) => {
    paths.push(new URL(request.url).pathname);
  };
  server.events.on("request:start", onRequest);
  onTestFinished(() => {
    server.events.removeListener("request:start", onRequest);
  });
  return paths;
}
