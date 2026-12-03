import { createFileRoute, redirect } from "@tanstack/react-router";

/** The settings open on the account page. */
export const Route = createFileRoute("/_authenticated/settings/")({
  beforeLoad: () => {
    throw redirect({ to: "/settings/account" });
  },
});
