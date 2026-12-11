import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";

import { initI18n } from "@/i18n";

import { fakeMetrics, heartRate, metricsPath } from "@/test/priorities";
import { problemResponse } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { fakeAuth, member, server } from "@/test/server";

/**
 * Opens the source priorities page for `member`, once it shows its heading,
 * `heading`.
 */
async function openPrioritiesPage(heading = "Source priorities") {
  server.use(...fakeAuth({ user: member, signedIn: true }));
  const rendered = renderRoute("/settings/priorities");
  await screen.findByRole("heading", { level: 1, name: heading });
  return rendered;
}

/**
 * The name and the target of each link of the list of types named `name`,
 * in order.
 */
async function listedTypes(name = "Source priorities") {
  const list = await screen.findByRole("list", { name });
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
    expect(screen.getByRole("link", { name: "Go to imports" })).toHaveAttribute(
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

  describe("translations", () => {
    const languages = [
      {
        lng: "en",
        title: "Source priorities",
        description:
          "Choose which source counts first for each type of data, ignore a source, or combine your scales.",
        types: [
          "HKQuantityTypeIdentifierUVExposure",
          "Sleep",
          "Steps",
          "Weight",
        ],
        empty: {
          title: "No data yet",
          description:
            "The types of your data appear here with your first import, so that you can choose which source counts first for each of them.",
          link: "Go to imports",
        },
      },
      {
        lng: "fr",
        title: "Priorités des sources",
        description:
          "Choisissez la source qui compte en premier pour chaque type de données, ignorez une source ou combinez vos balances.",
        types: [
          "HKQuantityTypeIdentifierUVExposure",
          "Pas",
          "Poids",
          "Sommeil",
        ],
        empty: {
          title: "Aucune donnée pour l'instant",
          description:
            "Les types de vos données apparaissent ici avec votre première importation, pour que vous choisissiez la source qui compte en premier pour chacun d'eux.",
          link: "Voir les importations",
        },
      },
    ];

    it.each(languages)(
      "given the app in $lng, then the page and the names of the types are translated, and sorted for the language",
      async ({ lng, title, description, types }) => {
        const i18n = await initI18n();
        await i18n.changeLanguage(lng);
        fakeMetrics();
        await openPrioritiesPage(title);

        expect(screen.getByText(description)).toBeInTheDocument();
        expect((await listedTypes(title)).map(([name]) => name)).toEqual(types);
      },
    );

    it.each(languages)(
      "given the app in $lng and no data, then the empty page is translated",
      async ({ lng, title, empty }) => {
        const i18n = await initI18n();
        await i18n.changeLanguage(lng);
        fakeMetrics([heartRate]);
        await openPrioritiesPage(title);

        expect(
          await screen.findByRole("heading", { level: 2, name: empty.title }),
        ).toBeInTheDocument();
        expect(screen.getByText(empty.description)).toBeInTheDocument();
        expect(
          screen.getByRole("link", { name: empty.link }),
        ).toBeInTheDocument();
      },
    );
  });
});
