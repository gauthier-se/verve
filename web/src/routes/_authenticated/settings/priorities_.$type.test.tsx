import { screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import {
  bodyMassPriorities,
  fakeMetrics,
  fakeMetricSources,
} from "@/test/priorities";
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
});
