import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";

import { initI18n } from "@/i18n";
import { layOutLists } from "@/test/list-layout";
import {
  bodyMassPriorities,
  fakeMetrics,
  fakeMetricSources,
  metricSourcesPath,
} from "@/test/priorities";
import { problemResponse } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { fakeAuth, member, server } from "@/test/server";

/**
 * Opens the editor of the type of `key` for `member`, once it shows the
 * heading `heading`.
 */
async function openEditor(key: string, heading: string) {
  server.use(...fakeAuth({ user: member, signedIn: true }));
  const rendered = renderRoute(`/settings/priorities/${key}`);
  await screen.findByRole("heading", { level: 1, name: heading });
  return rendered;
}

/**
 * The texts of `element` outside its buttons, each text node trimmed,
 * joined with a space.
 */
function textsOutsideButtons(element: HTMLElement) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const parts: string[] = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = (node.textContent ?? "").trim();
    if (text !== "" && node.parentElement?.closest("button") === null) {
      parts.push(text);
    }
  }
  return parts.join(" ");
}

/** The list of the sources in order. */
async function orderedList() {
  return screen.findByRole("list", { name: "Sources in order" });
}

/** The list of the ignored sources. */
async function ignoredList() {
  return screen.findByRole("list", { name: "Ignored sources" });
}

/** The texts of the items of `list`, outside their buttons. */
function itemTexts(list: HTMLElement) {
  return within(list).queryAllByRole("listitem").map(textsOutsideButtons);
}

/** Moves the focus with Tab until it reaches `target`. */
async function tabTo(user: UserEvent, target: HTMLElement) {
  for (let i = 0; i < 40 && document.activeElement !== target; i++) {
    await user.tab();
  }
  expect(target).toHaveFocus();
}

/** The live region of the page whose text is `text`, once it shows. */
async function findStatus(text: string) {
  return waitFor(() => {
    const status = screen
      .getAllByRole("status")
      .find((region) => region.textContent === text);
    expect(status).toBeDefined();
    return status;
  });
}

/** Tells whether a live region of the page has the text `text`. */
function hasStatus(text: string) {
  return screen
    .queryAllByRole("status")
    .some((region) => region.textContent === text);
}

/** The button that saves the changes. */
function saveButton() {
  return screen.getByRole("button", { name: "Save" });
}

/** The button that undoes the changes. */
function undoButton() {
  return screen.getByRole("button", { name: "Undo changes" });
}

/** Ignores the source in order shown as `displayName`, with the mouse. */
async function ignore(user: UserEvent, displayName: string) {
  await user.click(
    within(await orderedList()).getByRole("button", {
      name: `Ignore ${displayName}`,
    }),
  );
}

describe("source priority editor", () => {
  describe("sources", () => {
    it("given the priorities of a type, then the editor shows the ordered sources and the ignored ones, each with its display name and translated kind, under the translated name of the type", async () => {
      fakeMetrics();
      fakeMetricSources();
      await openEditor("body_mass", "Weight");

      expect(itemTexts(await orderedList())).toEqual([
        "Withings Scale",
        "MyFitnessPal App",
        "Health Manual entry",
      ]);
      expect(itemTexts(await ignoredList())).toEqual(["Alex's iPhone Phone"]);
    });

    it("given an uncurated type, then the editor shows it by its identifier", async () => {
      fakeMetrics();
      fakeMetricSources({ uv_exposure: bodyMassPriorities });
      await openEditor("uv_exposure", "HKQuantityTypeIdentifierUVExposure");

      expect(itemTexts(await orderedList())).toHaveLength(3);
    });

    it("given no ignored source, then the editor says so", async () => {
      fakeMetrics();
      fakeMetricSources();
      await openEditor("step_count", "Steps");

      expect(itemTexts(await orderedList())).toEqual([
        "Health Auto Export Aggregated",
        "My watch Watch",
        "Alex's iPhone Phone",
        "Health Manual entry",
      ]);
      expect(
        screen.queryByRole("list", { name: "Ignored sources" }),
      ).not.toBeInTheDocument();
      expect(screen.getByText("No source is ignored.")).toBeInTheDocument();
    });

    it("given a type key that the metric types do not list, then the editor shows the not-found page in the settings", async () => {
      fakeMetrics();
      fakeMetricSources();
      server.use(...fakeAuth({ user: member, signedIn: true }));
      renderRoute("/settings/priorities/not_a_type");

      const main = await screen.findByRole("main");
      expect(
        await within(main).findByRole("heading", {
          level: 1,
          name: "Page not found",
        }),
      ).toBeInTheDocument();
      expect(
        within(main).getByRole("navigation", { name: "Settings" }),
      ).toBeInTheDocument();
    });
  });

  describe("ignored sources", () => {
    it("given a source in order, when the user ignores it with the mouse, then it moves to the end of the ignored sources", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeMetricSources();
      await openEditor("body_mass", "Weight");

      await user.click(
        within(await orderedList()).getByRole("button", {
          name: "Ignore MyFitnessPal",
        }),
      );

      expect(itemTexts(await orderedList())).toEqual([
        "Withings Scale",
        "Health Manual entry",
      ]);
      expect(itemTexts(await ignoredList())).toEqual([
        "Alex's iPhone Phone",
        "MyFitnessPal App",
      ]);
    });

    it("given an ignored source, when the user uses it again with the mouse, then it moves to the end of the sources in order", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeMetricSources();
      await openEditor("body_mass", "Weight");

      await user.click(
        within(await ignoredList()).getByRole("button", {
          name: "Use Alex's iPhone again",
        }),
      );

      expect(itemTexts(await orderedList())).toEqual([
        "Withings Scale",
        "MyFitnessPal App",
        "Health Manual entry",
        "Alex's iPhone Phone",
      ]);
      expect(
        screen.queryByRole("list", { name: "Ignored sources" }),
      ).not.toBeInTheDocument();
    });

    it("given a source, when the user ignores it with the keyboard, then it moves to the ignored sources, whose button that uses it again takes the focus, and Enter there moves it back", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeMetricSources();
      await openEditor("body_mass", "Weight");

      await tabTo(
        user,
        within(await orderedList()).getByRole("button", {
          name: "Ignore Withings",
        }),
      );
      await user.keyboard("{Enter}");

      expect(itemTexts(await ignoredList())).toEqual([
        "Alex's iPhone Phone",
        "Withings Scale",
      ]);
      expect(
        within(await ignoredList()).getByRole("button", {
          name: "Use Withings again",
        }),
      ).toHaveFocus();

      await user.keyboard("{Enter}");

      expect(itemTexts(await orderedList())).toEqual([
        "MyFitnessPal App",
        "Health Manual entry",
        "Withings Scale",
      ]);
      expect(
        within(await orderedList()).getByRole("button", {
          name: "Ignore Withings",
        }),
      ).toHaveFocus();
    });
  });

  describe("combine mode", () => {
    it("given a discrete type, then the editor offers to combine the sources, unchecked as the priorities say", async () => {
      fakeMetrics();
      fakeMetricSources();
      await openEditor("body_mass", "Weight");

      expect(
        await screen.findByRole("checkbox", { name: /^Combine the sources/ }),
      ).not.toBeChecked();
    });

    it("given a discrete type whose sources are combined, then the box is checked", async () => {
      fakeMetrics();
      fakeMetricSources({
        body_mass: { ...bodyMassPriorities, combine: true },
      });
      await openEditor("body_mass", "Weight");

      expect(
        await screen.findByRole("checkbox", { name: /^Combine the sources/ }),
      ).toBeChecked();
    });

    it.each([
      { key: "step_count", name: "Steps", aggregation: "cumulative" },
      { key: "sleep_analysis", name: "Sleep", aggregation: "category" },
    ])(
      "given a $aggregation type, then the editor does not offer to combine the sources",
      async ({ key, name }) => {
        fakeMetrics();
        fakeMetricSources({ [key]: bodyMassPriorities });
        await openEditor(key, name);

        await orderedList();
        expect(
          screen.queryByRole("checkbox", { name: /^Combine the sources/ }),
        ).not.toBeInTheDocument();
      },
    );
  });

  describe("saving", () => {
    layOutLists();

    it("given the saved priorities, then nothing is marked as unsaved, and saving and undoing are unavailable", async () => {
      fakeMetrics();
      fakeMetricSources();
      await openEditor("body_mass", "Weight");

      await orderedList();
      expect(hasStatus("Unsaved changes.")).toBe(false);
      expect(saveButton()).toBeDisabled();
      expect(undoButton()).toBeDisabled();
    });

    it("given a source moved with the keyboard and another ignored, when the user saves, then the app sends the whole order, the ignored sources and the combine mode in one PUT, says that the type is being recomputed, and shows the priorities as the API answered them", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      const { updates } = fakeMetricSources();
      await openEditor("body_mass", "Weight");

      within(await orderedList())
        .getByRole("button", { name: "Move Health" })
        .focus();
      await user.keyboard("[Space][ArrowUp][ArrowUp][Space]");
      await ignore(user, "MyFitnessPal");
      expect(itemTexts(await orderedList())).toEqual([
        "Health Manual entry",
        "Withings Scale",
      ]);
      await findStatus("Unsaved changes.");

      await user.click(saveButton());

      await findStatus(
        "Saved. Weight is being recomputed, which can take a moment.",
      );
      expect(updates).toEqual([
        {
          type: "body_mass",
          body: { order: [3, 4], ignored: [2, 8], combine: false },
        },
      ]);
      expect(itemTexts(await orderedList())).toEqual([
        "Health Manual entry",
        "Withings Scale",
      ]);
      expect(itemTexts(await ignoredList())).toEqual([
        "Alex's iPhone Phone",
        "MyFitnessPal App",
      ]);
      expect(saveButton()).toBeDisabled();
      expect(
        screen.getByRole("heading", { level: 2, name: "Sources in order" }),
      ).toHaveFocus();
    });

    it("given the sources of a discrete type combined, when the user saves, then the app sends the combine mode", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      const { updates } = fakeMetricSources();
      await openEditor("body_mass", "Weight");

      await user.click(
        await screen.findByRole("checkbox", { name: /^Combine the sources/ }),
      );
      await findStatus("Unsaved changes.");
      await user.click(saveButton());

      await findStatus(
        "Saved. Weight is being recomputed, which can take a moment.",
      );
      expect(updates).toEqual([
        {
          type: "body_mass",
          body: { order: [4, 8, 3], ignored: [2], combine: true },
        },
      ]);
      expect(
        screen.getByRole("checkbox", { name: /^Combine the sources/ }),
      ).toBeChecked();
    });

    it("given changes, when the user undoes them, then the editor shows the saved priorities again, no longer marks changes as unsaved, and sends nothing", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      const { updates } = fakeMetricSources();
      await openEditor("body_mass", "Weight");

      await ignore(user, "Withings");
      await user.click(
        screen.getByRole("checkbox", { name: /^Combine the sources/ }),
      );
      await user.click(undoButton());

      expect(itemTexts(await orderedList())).toEqual([
        "Withings Scale",
        "MyFitnessPal App",
        "Health Manual entry",
      ]);
      expect(itemTexts(await ignoredList())).toEqual(["Alex's iPhone Phone"]);
      expect(
        screen.getByRole("checkbox", { name: /^Combine the sources/ }),
      ).not.toBeChecked();
      expect(hasStatus("Unsaved changes.")).toBe(false);
      expect(undoButton()).toBeDisabled();
      expect(
        screen.getByRole("heading", { level: 2, name: "Sources in order" }),
      ).toHaveFocus();
      expect(updates).toEqual([]);
    });

    it("given a change undone by hand, then nothing is marked as unsaved", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeMetricSources();
      await openEditor("body_mass", "Weight");

      await ignore(user, "Health");
      await findStatus("Unsaved changes.");
      await user.click(
        within(await ignoredList()).getByRole("button", {
          name: "Use Health again",
        }),
      );

      expect(hasStatus("Unsaved changes.")).toBe(false);
      expect(saveButton()).toBeDisabled();
    });

    it.each([
      {
        code: "source_unknown",
        status: 422,
        message:
          "One of these sources no longer exists, for example after a merge. Reload the page and try again.",
      },
      {
        code: "source_listed_twice",
        status: 422,
        message: "A source is listed twice. Reload the page and try again.",
      },
      {
        code: "combine_not_discrete",
        status: 422,
        message: "The sources of this type of data cannot be combined.",
      },
      {
        code: "not_found",
        status: 404,
        message: "This item no longer exists. Reload the page.",
      },
      {
        code: "internal_error",
        status: 500,
        message: "Something went wrong. Try again.",
      },
    ])(
      "given a save that fails with $code, then the error is translated, and the changes stay on the page, still unsaved",
      async ({ code, status, message }) => {
        const user = userEvent.setup();
        fakeMetrics();
        fakeMetricSources();
        server.use(
          http.put(metricSourcesPath("body_mass"), () =>
            problemResponse({ title: "Error", status, code }),
          ),
        );
        await openEditor("body_mass", "Weight");

        await ignore(user, "Withings");
        await user.click(saveButton());

        expect(await screen.findByRole("alert")).toHaveTextContent(message);
        expect(itemTexts(await ignoredList())).toEqual([
          "Alex's iPhone Phone",
          "Withings Scale",
        ]);
        expect(hasStatus("Unsaved changes.")).toBe(true);
        expect(saveButton()).toBeEnabled();
      },
    );

    it("given a failed save, when the user changes the priorities again, then the error goes away", async () => {
      const user = userEvent.setup();
      fakeMetrics();
      fakeMetricSources();
      server.use(
        http.put(metricSourcesPath("body_mass"), () =>
          problemResponse({
            title: "Error",
            status: 422,
            code: "source_unknown",
          }),
        ),
      );
      await openEditor("body_mass", "Weight");

      await ignore(user, "Withings");
      await user.click(saveButton());
      await screen.findByRole("alert");
      await ignore(user, "Health");

      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(hasStatus("Unsaved changes.")).toBe(true);
    });
  });

  describe("translations", () => {
    const languages = [
      {
        lng: "en",
        title: "Weight",
        description: "Choose which source counts first for this type of data.",
        order: {
          title: "Sources in order",
          description:
            "Each hour uses the first source in this order that has data for it.",
          items: ["Withings Scale", "MyFitnessPal App", "Health Manual entry"],
          move: "Move Withings",
          ignore: "Ignore Withings",
          ignoreText: "Ignore",
        },
        ignored: {
          title: "Ignored sources",
          description: "An ignored source never counts.",
          items: ["Alex's iPhone Phone"],
          restore: "Use Alex's iPhone again",
          restoreText: "Use again",
          empty: "No source is ignored.",
          emptyType: "Steps",
        },
        combine: {
          label: /^Combine the sources/,
          description:
            "Every source that is not ignored counts, as when you weigh yourself on two scales in turn. The order then does not matter.",
        },
        unsaved: "Unsaved changes.",
        save: "Save",
        undo: "Undo changes",
        saved: "Saved. Weight is being recomputed, which can take a moment.",
        errors: [
          {
            code: "source_unknown",
            message:
              "One of these sources no longer exists, for example after a merge. Reload the page and try again.",
          },
          {
            code: "source_listed_twice",
            message: "A source is listed twice. Reload the page and try again.",
          },
          {
            code: "combine_not_discrete",
            message: "The sources of this type of data cannot be combined.",
          },
        ],
      },
      {
        lng: "fr",
        title: "Poids",
        description:
          "Choisissez la source qui compte en premier pour ce type de données.",
        order: {
          title: "Sources par ordre de priorité",
          description:
            "Chaque heure utilise la première source de cet ordre qui a des données pour elle.",
          items: [
            "Withings Balance",
            "MyFitnessPal Application",
            "Health Saisie manuelle",
          ],
          move: "Déplacer Withings",
          ignore: "Ignorer Withings",
          ignoreText: "Ignorer",
        },
        ignored: {
          title: "Sources ignorées",
          description: "Une source ignorée ne compte jamais.",
          items: ["Alex's iPhone Téléphone"],
          restore: "Réutiliser Alex's iPhone",
          restoreText: "Réutiliser",
          empty: "Aucune source n'est ignorée.",
          emptyType: "Pas",
        },
        combine: {
          label: /^Combiner les sources/,
          description:
            "Toutes les sources non ignorées comptent, comme lorsque vous vous pesez sur deux balances tour à tour. L'ordre n'a alors pas d'importance.",
        },
        unsaved: "Modifications non enregistrées.",
        save: "Enregistrer",
        undo: "Annuler les modifications",
        saved:
          "Enregistré. Le recalcul de Poids est en cours, ce qui peut prendre un moment.",
        errors: [
          {
            code: "source_unknown",
            message:
              "Une de ces sources n'existe plus, par exemple après une fusion. Rechargez la page et réessayez.",
          },
          {
            code: "source_listed_twice",
            message:
              "Une source apparaît deux fois. Rechargez la page et réessayez.",
          },
          {
            code: "combine_not_discrete",
            message:
              "Les sources de ce type de données ne peuvent pas être combinées.",
          },
        ],
      },
    ];

    /** Opens the editor of `key` in `lng`, whose heading is `title`. */
    async function openTranslatedEditor(
      lng: string,
      key: string,
      title: string,
    ) {
      const i18n = await initI18n();
      await i18n.changeLanguage(lng);
      return openEditor(key, title);
    }

    it.each(languages)(
      "given the app in $lng, then the editor, its sections, the kinds, the buttons of each source and the combine mode are translated",
      async ({ lng, title, description, order, ignored, combine }) => {
        fakeMetrics();
        fakeMetricSources();
        await openTranslatedEditor(lng, "body_mass", title);

        expect(screen.getByText(description)).toBeInTheDocument();
        const orderList = await screen.findByRole("list", {
          name: order.title,
        });
        expect(screen.getByText(order.description)).toBeInTheDocument();
        expect(itemTexts(orderList)).toEqual(order.items);
        expect(
          within(orderList).getByRole("button", { name: order.move }),
        ).toBeInTheDocument();
        expect(
          within(orderList).getByRole("button", { name: order.ignore }),
        ).toHaveTextContent(order.ignoreText);
        const ignoredSources = screen.getByRole("list", {
          name: ignored.title,
        });
        expect(screen.getByText(ignored.description)).toBeInTheDocument();
        expect(itemTexts(ignoredSources)).toEqual(ignored.items);
        expect(
          within(ignoredSources).getByRole("button", {
            name: ignored.restore,
          }),
        ).toHaveTextContent(ignored.restoreText);
        expect(
          screen.getByRole("checkbox", { name: combine.label }),
        ).toHaveAccessibleDescription(combine.description);
      },
    );

    it.each(languages)(
      "given the app in $lng and no ignored source, then the editor says so, translated",
      async ({ lng, ignored }) => {
        fakeMetrics();
        fakeMetricSources();
        await openTranslatedEditor(lng, "step_count", ignored.emptyType);

        expect(await screen.findByText(ignored.empty)).toBeInTheDocument();
      },
    );

    it.each(languages)(
      "given the app in $lng, then the unsaved mark, the buttons and the notice of a save are translated",
      async ({ lng, title, order, unsaved, save, undo, saved }) => {
        const user = userEvent.setup();
        fakeMetrics();
        fakeMetricSources();
        await openTranslatedEditor(lng, "body_mass", title);

        const orderList = await screen.findByRole("list", {
          name: order.title,
        });
        expect(screen.getByRole("button", { name: undo })).toBeDisabled();
        await user.click(
          within(orderList).getByRole("button", { name: order.ignore }),
        );
        await findStatus(unsaved);
        await user.click(screen.getByRole("button", { name: save }));

        await findStatus(saved);
      },
    );

    it.each(
      languages.flatMap(({ lng, title, order, save, errors }) =>
        errors.map(({ code, message }) => ({
          lng,
          title,
          order,
          save,
          code,
          message,
        })),
      ),
    )(
      "given the app in $lng, when a save fails with $code, then its error is translated",
      async ({ lng, title, order, save, code, message }) => {
        const user = userEvent.setup();
        fakeMetrics();
        fakeMetricSources();
        server.use(
          http.put(metricSourcesPath("body_mass"), () =>
            problemResponse({ title: "Error", status: 422, code }),
          ),
        );
        await openTranslatedEditor(lng, "body_mass", title);

        await user.click(
          within(
            await screen.findByRole("list", { name: order.title }),
          ).getByRole("button", { name: order.ignore }),
        );
        await user.click(screen.getByRole("button", { name: save }));

        expect(await screen.findByRole("alert")).toHaveTextContent(message);
      },
    );
  });
});
