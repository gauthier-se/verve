import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute(
  "/_authenticated/settings/priorities_/$type",
)({
  component: PriorityEditor,
});

/** The editor of the priorities of the sources of one metric type. */
function PriorityEditor() {
  return null;
}
