import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";

import { fakeMetrics, heartRate, metricsPath } from "@/test/priorities";
import { problemResponse } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { fakeAuth, member, server } from "@/test/server";

/** Opens the source priorities page for `member`, once it shows its heading. */
async function openPrioritiesPage() {
  server.use(...fakeAuth({ user: member, signedIn: true }));
  const rendered = renderRoute("/settings/priorities");
  await screen.findByRole("heading", { level: 1, name: "Source priorities" });
  return rendered;
}

/** The name and the target of each link of the list of types, in order. */
async function listedTypes() {
  const list = await screen.findByRole("list", { name: "Source priorities" });
  return within(list)
    .getAllByRole("link")
    .map((link) => [link.textContent, link.getAttribute("href")]);
}

describe("source priorities page", () => {
  it("given metric types, then it lists those that the user has data of by their translated name, an uncurated type by its identifier, sorted by name, each linking to the editor of its type", async () => {
    fakeMetrics();
    await openPrioritiesPage();

    expect(await listedTypes()).toEqual([
      [
        "HKQuantityTypeIdentifierUVExposure",
        "/settings/priorities/uv_exposure",
      ],
      ["Sleep", "/settings/priorities/sleep_analysis"],
      ["Steps", "/settings/priorities/step_count"],
      ["Weight", "/settings/priorities/body_mass"],
    ]);
  });

  it("given a type of the list, when the user follows its link, then the editor of the type opens", async () => {
    const user = userEvent.setup();
    fakeMetrics();
    const { router } = await openPrioritiesPage();

    const list = await screen.findByRole("list", { name: "Source priorities" });
    await user.click(within(list).getByRole("link", { name: "Steps" }));

    expect(router.state.location.pathname).toBe(
      "/settings/priorities/step_count",
    );
  });

  it("given no type that the user has data of, then the page says that the types appear with the first import and links to the imports page", async () => {
    fakeMetrics([heartRate]);
    await openPrioritiesPage();

    expect(
      await screen.findByRole("heading", { level: 2, name: "No data yet" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("list", { name: "Source priorities" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View imports" })).toHaveAttribute(
      "href",
      "/imports",
    );
  });

  it("given a failed request of the types, then the page shows the error, translated", async () => {
    server.use(
      http.get(metricsPath, () =>
        problemResponse({
          title: "Internal Server Error",
          status: 500,
          code: "internal_error",
        }),
      ),
    );
    await openPrioritiesPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong. Try again.",
    );
  });
});
