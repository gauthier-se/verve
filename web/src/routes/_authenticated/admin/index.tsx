import { createFileRoute, redirect } from "@tanstack/react-router";

/** The admin area opens on the users page. */
export const Route = createFileRoute("/_authenticated/admin/")({
  beforeLoad: () => {
    throw redirect({ to: "/admin/users" });
  },
});
