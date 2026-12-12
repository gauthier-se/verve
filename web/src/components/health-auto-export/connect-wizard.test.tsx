import type { QueryClient } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { http } from "msw";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import type { HaeAutomation } from "@/api/generated";
import { initI18n } from "@/i18n";
import { fakeAutomations, metricsAutomation } from "@/test/hae-automations";
import { problemResponse } from "@/test/problem";
import { renderRoute } from "@/test/render";
import { fakeAuth, member, server } from "@/test/server";
import { createdSecret, fakeTokens, tokensPath } from "@/test/tokens";

/** The current time of every test. */
const now = new Date("2026-11-11T12:00:00Z");

/** The URL that every automation of the app posts to. */
const url = `${window.location.origin}/api/v1/ingest/health-auto-export`;

/** The headings of the steps of the wizard, in order. */
const stepHeadings = [
  "Step 1 of 4: Create the token",
  "Step 2 of 4: Enter the URL and the header",
  "Step 3 of 4: Create the automations",
  "Step 4 of 4: Wait for the first sync",
] as const;

/**
 * Opens the Health Auto Export page of `member` with `automations`, then the
 * wizard with its button, and returns the wizard and the fake automations.
 */
async function openWizard(user: UserEvent, automations: HaeAutomation[] = []) {
  const fake = fakeAutomations(automations);
  server.use(...fakeAuth({ user: member, signedIn: true }));
  const rendered = renderRoute("/settings/health-auto-export");
  await user.click(
    await screen.findByRole("button", { name: "Connect Health Auto Export" }),
  );
  const wizard = await screen.findByRole("dialog", {
    name: "Connect Health Auto Export",
  });
  return { ...rendered, wizard, automations: fake };
}

/** The heading of the current step of `wizard`, once it shows `name`. */
function findStep(wizard: HTMLElement, name: string) {
  return within(wizard).findByRole("heading", { level: 3, name });
}

/**
 * Moves `wizard` from its first step to step `step`, creating the token with
 * its default name on the way.
 */
async function goToStep(user: UserEvent, wizard: HTMLElement, step: number) {
  if (step >= 2) {
    await user.click(
      within(wizard).getByRole("button", { name: "Create token" }),
    );
    await findStep(wizard, stepHeadings[1]);
  }
  if (step >= 3) {
    await user.click(within(wizard).getByRole("button", { name: "Next" }));
    await findStep(wizard, stepHeadings[2]);
  }
  if (step >= 4) {
    await user.click(within(wizard).getByRole("button", { name: "Next" }));
    await findStep(wizard, stepHeadings[3]);
  }
}

/**
 * Fakes the timers, which the polls of the wizard use, with timers that also
 * advance on their own with real time, and returns a user that advances them.
 */
function setUpAdvancingTimers() {
  vi.useRealTimers();
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "Date",
    ],
    shouldAdvanceTime: true,
  });
  vi.setSystemTime(now);
  return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
}

/** Advances the timers by `ms` milliseconds, with the updates they cause. */
async function advance(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

/** An ISO time `seconds` seconds after `now`. */
function afterNow(seconds: number) {
  return new Date(now.getTime() + seconds * 1000).toISOString();
}

/** Moves the focus with Tab until it reaches `target`. */
async function tabTo(user: UserEvent, target: HTMLElement) {
  for (let i = 0; i < 40 && document.activeElement !== target; i++) {
    await user.tab();
  }
  expect(target).toHaveFocus();
}

/** The texts of the cells of each row of `table`, without its header. */
function rowTexts(table: HTMLElement) {
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    );
}

/** Everything that the query cache of the app holds. */
function queryCacheContents(queryClient: QueryClient) {
  return JSON.stringify(
    queryClient
      .getQueryCache()
      .getAll()
      .map((query) => query.state),
  );
}

/** Everything that the mutation cache of the app holds. */
function mutationCacheContents(queryClient: QueryClient) {
  return JSON.stringify(
    queryClient
      .getMutationCache()
      .getAll()
      .map((mutation) => mutation.state),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Connect Health Auto Export wizard", () => {
  describe("token", () => {
    it("given the first step, when the user confirms the default name, then the app creates a token named Health Auto Export with the scopes of the Health Auto Export preset", async () => {
      const user = userEvent.setup();
      const { created } = fakeTokens();
      const { wizard } = await openWizard(user);

      expect(await findStep(wizard, stepHeadings[0])).toBeVisible();
      expect(
        within(wizard).getByRole("textbox", { name: "Token name" }),
      ).toHaveValue("Health Auto Export");
      await user.click(
        within(wizard).getByRole("button", { name: "Create token" }),
      );

      expect(await findStep(wizard, stepHeadings[1])).toBeVisible();
      expect(created).toEqual([
        { name: "Health Auto Export", scopes: ["ingest"] },
      ]);
    });

    it("given the first step, when the user changes the name and confirms it, then the token has that name", async () => {
      const user = userEvent.setup();
      const { created } = fakeTokens();
      const { wizard } = await openWizard(user);
      const name = within(wizard).getByRole("textbox", { name: "Token name" });

      await user.clear(name);
      await user.type(name, "Alice's iPhone{Enter}");

      await findStep(wizard, stepHeadings[1]);
      expect(created).toEqual([{ name: "Alice's iPhone", scopes: ["ingest"] }]);
    });

    it("given an empty name, when the user confirms it, then the field says that it is required and nothing is sent", async () => {
      const user = userEvent.setup();
      const { created } = fakeTokens();
      const { wizard } = await openWizard(user);
      const name = within(wizard).getByRole("textbox", { name: "Token name" });

      await user.clear(name);
      await user.click(
        within(wizard).getByRole("button", { name: "Create token" }),
      );

      expect(name).toHaveAttribute("aria-invalid", "true");
      expect(name).toHaveAccessibleDescription("Enter a name.");
      expect(created).toEqual([]);
    });

    it("given a creation that fails, then the step says so and keeps the name", async () => {
      const user = userEvent.setup();
      fakeTokens();
      server.use(
        http.post(tokensPath, () =>
          problemResponse({
            title: "Internal Server Error",
            status: 500,
            code: "internal",
          }),
        ),
      );
      const { wizard } = await openWizard(user);

      await user.click(
        within(wizard).getByRole("button", { name: "Create token" }),
      );

      expect(await within(wizard).findByRole("alert")).toHaveTextContent(
        "Something went wrong. Try again.",
      );
      expect(
        within(wizard).getByRole("heading", { level: 3 }),
      ).toHaveAccessibleName(stepHeadings[0]);
      expect(
        within(wizard).getByRole("textbox", { name: "Token name" }),
      ).toHaveValue("Health Auto Export");
    });
  });

  describe("URL and header", () => {
    it("given the second step, then it shows the URL, the header key and its value with the token, each with a copy button, and says that the token is shown only once", async () => {
      const user = userEvent.setup();
      fakeTokens();
      const { wizard } = await openWizard(user);
      await goToStep(user, wizard, 2);

      expect(
        within(wizard).getByText(
          "In each REST API automation of Health Auto Export, enter this URL and add this header. Copy the header value now: Verve shows the token only once.",
        ),
      ).toBeInTheDocument();
      expect(within(wizard).getByRole("textbox", { name: "URL" })).toHaveValue(
        url,
      );
      expect(
        within(wizard).getByRole("textbox", { name: "Header key" }),
      ).toHaveValue("Authorization");
      expect(
        within(wizard).getByRole("textbox", { name: "Header value" }),
      ).toHaveValue(`Bearer ${createdSecret}`);

      await user.click(
        within(wizard).getByRole("button", { name: "Copy URL" }),
      );
      expect(await navigator.clipboard.readText()).toBe(url);
      await user.click(
        within(wizard).getByRole("button", { name: "Copy header key" }),
      );
      expect(await navigator.clipboard.readText()).toBe("Authorization");
      await user.click(
        within(wizard).getByRole("button", { name: "Copy header value" }),
      );
      expect(await navigator.clipboard.readText()).toBe(
        `Bearer ${createdSecret}`,
      );
    });

    it("given a browser without a clipboard, as over plain HTTP, when the user copies the header value, then the wizard says to copy it by hand", async () => {
      const user = userEvent.setup();
      fakeTokens();
      const { wizard } = await openWizard(user);
      await goToStep(user, wizard, 2);
      // The DOM types declare a clipboard in every context.
      vi.spyOn(navigator, "clipboard", "get").mockReturnValue(
        undefined as unknown as Clipboard,
      );
      onTestFinished(() => {
        vi.restoreAllMocks();
      });

      await user.click(
        within(wizard).getByRole("button", { name: "Copy header value" }),
      );

      expect(
        await within(wizard).findByText(
          "Copying failed. Select the text and copy it.",
        ),
      ).toBeInTheDocument();
    });
  });

  describe("automations", () => {
    it("given the third step, then it shows the four recommended automations of the guide", async () => {
      const user = userEvent.setup();
      fakeTokens();
      const { wizard } = await openWizard(user);
      await goToStep(user, wizard, 3);

      const table = within(wizard).getByRole("table", {
        name: "Recommended automations",
      });
      expect(
        within(table)
          .getAllByRole("columnheader")
          .map((header) => header.textContent),
      ).toEqual(["Automation", "Data Type", "Settings", "Sync Frequency"]);
      expect(rowTexts(table)).toEqual([
        [
          "Verve metrics",
          "Health Metrics: every metric except sleep analysis",
          "Summarize Data on, Time Grouping hours",
          "Every hour",
        ],
        [
          "Verve sleep",
          "Health Metrics: sleep analysis only",
          "Summarize Data off",
          "Daily, mid-morning, after you wake up",
        ],
        [
          "Verve workouts",
          "Workouts",
          "Include Route Data on, Include Workout Metrics on, workout metrics Time Grouping minutes",
          "Every few hours",
        ],
        [
          "Verve events",
          "Symptoms, Cycle Tracking, Heart Rate Notifications",
          "Default",
          "Daily",
        ],
      ]);
    });

    it("given the third step, then it shows the settings shared by every automation of the guide, and links to the guide", async () => {
      const user = userEvent.setup();
      fakeTokens();
      const { wizard } = await openWizard(user);
      await goToStep(user, wizard, 3);

      const table = within(wizard).getByRole("table", {
        name: "Settings shared by every automation",
      });
      expect(
        within(table)
          .getAllByRole("columnheader")
          .map((header) => header.textContent),
      ).toEqual(["Setting of the app", "Value", "Why"]);
      expect(rowTexts(table)).toEqual([
        ["Automation Type", "REST API", "Verve receives pushes over HTTP"],
        ["URL", url, "The endpoint of Verve for the app"],
        [
          "HTTP Headers",
          "Authorization: Bearer <token>",
          "Verve refuses a request without a valid token",
        ],
        ["Export Format", "JSON", "Verve answers 415 to CSV and Markdown"],
        ["Export Version", "Version 2", "Verve does not read version 1"],
        [
          "Date Range",
          "Since Last Sync",
          "Each run sends what the previous one missed, so a skipped run loses nothing",
        ],
        [
          "Batch Requests",
          "On",
          "Splits a large export across several requests, each well under the size limit of Verve",
        ],
        ["Enabled", "On, once the rest is set", ""],
      ]);
      const guide = within(wizard).getByRole("link", {
        name: "Read the setup guide",
      });
      expect(guide).toHaveAttribute(
        "href",
        "https://github.com/gauthier-se/verve/blob/main/docs/guides/health-auto-export.md",
      );
      // The guide opens apart from the wizard, which would lose its token.
      expect(guide).toHaveAttribute("target", "_blank");
    });

    it("given the third step, when the user goes back, then the second step shows the token again", async () => {
      const user = userEvent.setup();
      fakeTokens();
      const { wizard } = await openWizard(user);
      await goToStep(user, wizard, 3);

      await user.click(within(wizard).getByRole("button", { name: "Back" }));

      await findStep(wizard, stepHeadings[1]);
      expect(
        within(wizard).getByRole("textbox", { name: "Header value" }),
      ).toHaveValue(`Bearer ${createdSecret}`);
    });
  });

  describe("first sync", () => {
    it("given the last step, then it waits for the first request and links to the imports page, whose report tells why an import failed", async () => {
      const user = userEvent.setup();
      fakeTokens();
      const { wizard } = await openWizard(user);
      await goToStep(user, wizard, 4);

      expect(within(wizard).getByRole("status")).toHaveTextContent(
        "Waiting for the first request",
      );
      expect(
        within(wizard).getByText(
          "Each request of the app becomes an import. If one fails, its report on the imports page tells why.",
        ),
      ).toBeInTheDocument();
      expect(
        within(wizard).getByRole("link", { name: "Open the imports page" }),
      ).toHaveAttribute("href", "/imports");
    });

    it("given the last step, then the wizard fetches the automations every 5 seconds", async () => {
      const user = setUpAdvancingTimers();
      fakeTokens();
      const { wizard, automations } = await openWizard(user);
      await goToStep(user, wizard, 4);
      await waitFor(() => {
        expect(automations.lists.count).toBeGreaterThan(0);
      });
      const before = automations.lists.count;

      await advance(4_000);
      expect(automations.lists.count).toBe(before);
      await advance(1_500);
      await waitFor(() => {
        expect(automations.lists.count).toBe(before + 1);
      });
      await advance(5_000);
      await waitFor(() => {
        expect(automations.lists.count).toBe(before + 2);
      });
    });

    it("given an automation whose last request came before the wizard started, when the wizard fetches the automations again, then it still waits for the first request", async () => {
      const user = setUpAdvancingTimers();
      fakeTokens();
      const { wizard, automations } = await openWizard(user, [
        metricsAutomation,
      ]);
      await goToStep(user, wizard, 4);
      const before = automations.lists.count;

      await advance(5_500);

      await waitFor(() => {
        expect(automations.lists.count).toBeGreaterThan(before);
      });
      expect(within(wizard).getByRole("status")).toHaveTextContent(
        "Waiting for the first request",
      );
    });

    it("given the last step, when an automation sends its first request after the wizard started and then its first data, then the wizard says First request received, then First data received", async () => {
      const user = setUpAdvancingTimers();
      fakeTokens();
      const { wizard, automations } = await openWizard(user, [
        metricsAutomation,
      ]);
      await goToStep(user, wizard, 4);

      // An empty payload: the request completes without data.
      automations.replace([
        {
          ...metricsAutomation,
          lastRequestAt: afterNow(60),
          lastCompletedAt: afterNow(61),
        },
      ]);
      await advance(5_500);
      await waitFor(() => {
        expect(within(wizard).getByRole("status")).toHaveTextContent(
          "First request received",
        );
      });

      automations.replace([
        {
          ...metricsAutomation,
          lastRequestAt: afterNow(120),
          lastCompletedAt: afterNow(122),
          lastDataAt: afterNow(122),
        },
      ]);
      await advance(5_500);
      await waitFor(() => {
        expect(within(wizard).getByRole("status")).toHaveTextContent(
          "First data received",
        );
      });
    });

    it("given a first request that arrives while the page explains Health Auto Export, then the wizard stays open and the page lists the automation", async () => {
      const user = setUpAdvancingTimers();
      fakeTokens();
      const { wizard, automations } = await openWizard(user);
      await goToStep(user, wizard, 4);

      automations.replace([
        {
          ...metricsAutomation,
          lastRequestAt: afterNow(60),
          lastCompletedAt: afterNow(61),
          lastDataAt: afterNow(61),
        },
      ]);
      await advance(5_500);

      await waitFor(() => {
        expect(within(wizard).getByRole("status")).toHaveTextContent(
          "First data received",
        );
      });
      await user.click(within(wizard).getByRole("button", { name: "Done" }));
      expect(
        await screen.findByRole("table", { name: "Health Auto Export" }),
      ).toHaveTextContent("Verve metrics");
    });
  });

  describe("closing", () => {
    it.each([
      {
        step: 2,
        how: "presses Escape",
        close: (user: UserEvent) => user.keyboard("{Escape}"),
      },
      {
        step: 2,
        how: "chooses Close",
        close: (user: UserEvent, wizard: HTMLElement) =>
          user.click(within(wizard).getByRole("button", { name: "Close" })),
      },
      {
        step: 3,
        how: "presses Escape",
        close: (user: UserEvent) => user.keyboard("{Escape}"),
      },
      {
        step: 3,
        how: "chooses Close",
        close: (user: UserEvent, wizard: HTMLElement) =>
          user.click(within(wizard).getByRole("button", { name: "Close" })),
      },
      {
        step: 4,
        how: "presses Escape",
        close: (user: UserEvent) => user.keyboard("{Escape}"),
      },
      {
        step: 4,
        how: "chooses Done",
        close: (user: UserEvent, wizard: HTMLElement) =>
          user.click(within(wizard).getByRole("button", { name: "Done" })),
      },
    ])(
      "given the wizard at step $step, when the user $how, then the token leaves memory and stays on the tokens page",
      async ({ step, close }) => {
        const user = userEvent.setup();
        fakeTokens();
        const { wizard, queryClient } = await openWizard(user);
        await goToStep(user, wizard, step);
        expect(queryCacheContents(queryClient)).not.toContain(createdSecret);

        await close(user, wizard);

        await waitFor(() => {
          expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        });
        await waitFor(() => {
          expect(mutationCacheContents(queryClient)).not.toContain(
            createdSecret,
          );
        });
        expect(queryCacheContents(queryClient)).not.toContain(createdSecret);
        expect(
          screen.queryByDisplayValue(new RegExp(createdSecret)),
        ).not.toBeInTheDocument();

        const navigation = screen.getByRole("navigation", {
          name: "Settings",
        });
        await user.click(
          within(navigation).getByRole("link", { name: "API tokens" }),
        );
        const tokens = await screen.findByRole("table", {
          name: "API tokens",
        });
        expect(
          within(tokens).getByText("Health Auto Export"),
        ).toBeInTheDocument();
        expect(tokens).not.toHaveTextContent(createdSecret);
      },
    );

    it("given the first step, when the user cancels, then no token is created", async () => {
      const user = userEvent.setup();
      const { created } = fakeTokens();
      const { wizard } = await openWizard(user);

      await user.click(within(wizard).getByRole("button", { name: "Cancel" }));

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
      expect(created).toEqual([]);
    });

    it("given a wizard closed after its token was created, when the user opens it again, then it starts over at the first step with the default name", async () => {
      const user = userEvent.setup();
      fakeTokens();
      const { wizard } = await openWizard(user);
      await goToStep(user, wizard, 2);
      await user.keyboard("{Escape}");
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });

      await user.click(
        screen.getByRole("button", { name: "Connect Health Auto Export" }),
      );

      const reopened = await screen.findByRole("dialog", {
        name: "Connect Health Auto Export",
      });
      expect(await findStep(reopened, stepHeadings[0])).toBeVisible();
      expect(
        within(reopened).getByRole("textbox", { name: "Token name" }),
      ).toHaveValue("Health Auto Export");
    });
  });

  describe("keyboard", () => {
    it("given the keyboard only, when the user goes through every step, then each step works, takes the focus with its heading, and closing gives the focus back to the button", async () => {
      const user = userEvent.setup();
      const { created } = fakeTokens();
      fakeAutomations([]);
      server.use(...fakeAuth({ user: member, signedIn: true }));
      renderRoute("/settings/health-auto-export");
      const connect = await screen.findByRole("button", {
        name: "Connect Health Auto Export",
      });

      await tabTo(user, connect);
      await user.keyboard("{Enter}");
      const wizard = await screen.findByRole("dialog", {
        name: "Connect Health Auto Export",
      });
      await waitFor(async () => {
        expect(await findStep(wizard, stepHeadings[0])).toHaveFocus();
      });
      await tabTo(
        user,
        within(wizard).getByRole("textbox", { name: "Token name" }),
      );
      await user.keyboard("{Enter}");

      await waitFor(async () => {
        expect(await findStep(wizard, stepHeadings[1])).toHaveFocus();
      });
      expect(created).toEqual([
        { name: "Health Auto Export", scopes: ["ingest"] },
      ]);
      await tabTo(
        user,
        within(wizard).getByRole("button", { name: "Copy header value" }),
      );
      await user.keyboard("{Enter}");
      expect(await navigator.clipboard.readText()).toBe(
        `Bearer ${createdSecret}`,
      );
      await tabTo(user, within(wizard).getByRole("button", { name: "Next" }));
      await user.keyboard("{Enter}");

      await waitFor(async () => {
        expect(await findStep(wizard, stepHeadings[2])).toHaveFocus();
      });
      await tabTo(user, within(wizard).getByRole("button", { name: "Next" }));
      await user.keyboard("{Enter}");

      await waitFor(async () => {
        expect(await findStep(wizard, stepHeadings[3])).toHaveFocus();
      });
      await tabTo(user, within(wizard).getByRole("button", { name: "Back" }));
      await user.keyboard("{Enter}");
      await waitFor(async () => {
        expect(await findStep(wizard, stepHeadings[2])).toHaveFocus();
      });

      await user.keyboard("{Escape}");
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
      expect(connect).toHaveFocus();
    });
  });

  describe("translation", () => {
    const languages = [
      {
        lng: "en",
        title: "Connect Health Auto Export",
        description:
          "Four steps connect the app to Verve. If you close the wizard, a token already created stays on the API tokens page.",
        steps: stepHeadings,
        token: {
          description:
            "Health Auto Export sends its requests with an API token that can send data to Verve but never read it.",
          name: "Token name",
          cancel: "Cancel",
          submit: "Create token",
        },
        connection: {
          description:
            "In each REST API automation of Health Auto Export, enter this URL and add this header. Copy the header value now: Verve shows the token only once.",
          fields: ["URL", "Header key", "Header value"],
          copy: ["Copy URL", "Copy header key", "Copy header value"],
          close: "Close",
          next: "Next",
        },
        automations: {
          description:
            "In Health Auto Export, create these four automations of type REST API. Each name is a suggestion: the imports page shows the one each automation sends.",
          recommended: "Recommended automations",
          columns: ["Automation", "Data Type", "Settings", "Sync Frequency"],
          rows: [
            [
              "Verve metrics",
              "Health Metrics: every metric except sleep analysis",
              "Summarize Data on, Time Grouping hours",
              "Every hour",
            ],
            [
              "Verve sleep",
              "Health Metrics: sleep analysis only",
              "Summarize Data off",
              "Daily, mid-morning, after you wake up",
            ],
            [
              "Verve workouts",
              "Workouts",
              "Include Route Data on, Include Workout Metrics on, workout metrics Time Grouping minutes",
              "Every few hours",
            ],
            [
              "Verve events",
              "Symptoms, Cycle Tracking, Heart Rate Notifications",
              "Default",
              "Daily",
            ],
          ],
          shared: "Settings shared by every automation",
          sharedColumns: ["Setting of the app", "Value", "Why"],
          sharedRows: [
            ["Automation Type", "REST API", "Verve receives pushes over HTTP"],
            ["URL", url, "The endpoint of Verve for the app"],
            [
              "HTTP Headers",
              "Authorization: Bearer <token>",
              "Verve refuses a request without a valid token",
            ],
            ["Export Format", "JSON", "Verve answers 415 to CSV and Markdown"],
            ["Export Version", "Version 2", "Verve does not read version 1"],
            [
              "Date Range",
              "Since Last Sync",
              "Each run sends what the previous one missed, so a skipped run loses nothing",
            ],
            [
              "Batch Requests",
              "On",
              "Splits a large export across several requests, each well under the size limit of Verve",
            ],
            ["Enabled", "On, once the rest is set", ""],
          ],
          guide: "Read the setup guide",
          back: "Back",
        },
        sync: {
          description:
            "Run an automation once by hand in Health Auto Export. Verve checks for its requests every 5 seconds.",
          waiting: "Waiting for the first request",
          request: "First request received",
          data: "First data received",
          imports:
            "Each request of the app becomes an import. If one fails, its report on the imports page tells why.",
          importsLink: "Open the imports page",
          done: "Done",
        },
      },
      {
        lng: "fr",
        title: "Connecter Health Auto Export",
        description:
          "Quatre étapes connectent l'application à Verve. Si vous fermez l'assistant, un jeton déjà créé reste sur la page des jetons d'API.",
        steps: [
          "Étape 1 sur 4 : Créer le jeton",
          "Étape 2 sur 4 : Saisir l'URL et l'en-tête",
          "Étape 3 sur 4 : Créer les automatisations",
          "Étape 4 sur 4 : Attendre la première synchronisation",
        ],
        token: {
          description:
            "Health Auto Export envoie ses requêtes avec un jeton d'API qui peut envoyer des données à Verve mais jamais les lire.",
          name: "Nom du jeton",
          cancel: "Annuler",
          submit: "Créer le jeton",
        },
        connection: {
          description:
            "Dans chaque automatisation REST API de Health Auto Export, saisissez cette URL et ajoutez cet en-tête. Copiez la valeur de l'en-tête maintenant : Verve n'affiche le jeton qu'une fois.",
          fields: ["URL", "Clé de l'en-tête", "Valeur de l'en-tête"],
          copy: [
            "Copier l'URL",
            "Copier la clé de l'en-tête",
            "Copier la valeur de l'en-tête",
          ],
          close: "Fermer",
          next: "Suivant",
        },
        automations: {
          description:
            "Dans Health Auto Export, créez ces quatre automatisations de type REST API. Chaque nom est une suggestion : la page des importations affiche celui que chaque automatisation envoie.",
          recommended: "Automatisations recommandées",
          columns: [
            "Automatisation",
            "Data Type",
            "Réglages",
            "Sync Frequency",
          ],
          rows: [
            [
              "Verve metrics",
              "Health Metrics : toutes les mesures sauf l'analyse du sommeil",
              "Summarize Data activé, Time Grouping en heures",
              "Toutes les heures",
            ],
            [
              "Verve sleep",
              "Health Metrics : l'analyse du sommeil seulement",
              "Summarize Data désactivé",
              "Chaque jour, en milieu de matinée, après votre réveil",
            ],
            [
              "Verve workouts",
              "Workouts",
              "Include Route Data activé, Include Workout Metrics activé, Time Grouping des mesures d'entraînement en minutes",
              "Toutes les quelques heures",
            ],
            [
              "Verve events",
              "Symptoms, Cycle Tracking, Heart Rate Notifications",
              "Par défaut",
              "Chaque jour",
            ],
          ],
          shared: "Réglages communs à toutes les automatisations",
          sharedColumns: ["Réglage de l'application", "Valeur", "Pourquoi"],
          sharedRows: [
            [
              "Automation Type",
              "REST API",
              "Verve reçoit les envois de l'application par HTTP",
            ],
            ["URL", url, "Le point d'accès de Verve pour l'application"],
            [
              "HTTP Headers",
              "Authorization: Bearer <token>",
              "Verve refuse une requête sans jeton valide",
            ],
            ["Export Format", "JSON", "Verve répond 415 au CSV et au Markdown"],
            ["Export Version", "Version 2", "Verve ne lit pas la version 1"],
            [
              "Date Range",
              "Since Last Sync",
              "Chaque exécution envoie ce que la précédente a manqué : une exécution sautée ne perd rien",
            ],
            [
              "Batch Requests",
              "Activé",
              "Répartit un gros export sur plusieurs requêtes, chacune bien en dessous de la limite de taille de Verve",
            ],
            ["Enabled", "Activé, une fois le reste réglé", ""],
          ],
          guide: "Lire le guide d'installation",
          back: "Retour",
        },
        sync: {
          description:
            "Lancez une automatisation une fois à la main dans Health Auto Export. Verve vérifie ses requêtes toutes les 5 secondes.",
          waiting: "En attente de la première requête",
          request: "Première requête reçue",
          data: "Premières données reçues",
          imports:
            "Chaque requête de l'application devient une importation. Si l'une d'elles échoue, son rapport sur la page des importations dit pourquoi.",
          importsLink: "Ouvrir la page des importations",
          done: "Terminé",
        },
      },
    ];

    /** The texts of the column headers of `table`. */
    function columnTexts(table: HTMLElement) {
      return within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent);
    }

    it.each(languages)(
      "given the app in $lng, then every step of the wizard, its fields, its tables and its buttons are translated",
      async ({
        lng,
        title,
        description,
        steps,
        token,
        connection,
        automations,
        sync,
      }) => {
        const i18n = await initI18n();
        await i18n.changeLanguage(lng);
        const user = userEvent.setup();
        fakeTokens();
        fakeAutomations([]);
        server.use(...fakeAuth({ user: member, signedIn: true }));
        renderRoute("/settings/health-auto-export");
        await user.click(await screen.findByRole("button", { name: title }));
        const wizard = await screen.findByRole("dialog", { name: title });
        expect(wizard).toHaveAccessibleDescription(description);

        await findStep(wizard, steps[0]);
        expect(within(wizard).getByText(token.description)).toBeInTheDocument();
        expect(
          within(wizard).getByRole("textbox", { name: token.name }),
        ).toHaveValue("Health Auto Export");
        expect(
          within(wizard).getByRole("button", { name: token.cancel }),
        ).toBeInTheDocument();
        await user.click(
          within(wizard).getByRole("button", { name: token.submit }),
        );

        await findStep(wizard, steps[1]);
        expect(
          within(wizard).getByText(connection.description),
        ).toBeInTheDocument();
        for (const field of connection.fields) {
          expect(
            within(wizard).getByRole("textbox", { name: field }),
          ).toBeInTheDocument();
        }
        for (const copy of connection.copy) {
          expect(
            within(wizard).getByRole("button", { name: copy }),
          ).toBeInTheDocument();
        }
        expect(
          within(wizard).getByRole("button", { name: connection.close }),
        ).toBeInTheDocument();
        await user.click(
          within(wizard).getByRole("button", { name: connection.next }),
        );

        await findStep(wizard, steps[2]);
        expect(
          within(wizard).getByText(automations.description),
        ).toBeInTheDocument();
        const recommended = within(wizard).getByRole("table", {
          name: automations.recommended,
        });
        expect(columnTexts(recommended)).toEqual(automations.columns);
        expect(rowTexts(recommended)).toEqual(automations.rows);
        const shared = within(wizard).getByRole("table", {
          name: automations.shared,
        });
        expect(columnTexts(shared)).toEqual(automations.sharedColumns);
        expect(rowTexts(shared)).toEqual(automations.sharedRows);
        expect(
          within(wizard).getByRole("link", { name: automations.guide }),
        ).toBeInTheDocument();
        expect(
          within(wizard).getByRole("button", { name: automations.back }),
        ).toBeInTheDocument();
        await user.click(
          within(wizard).getByRole("button", { name: connection.next }),
        );

        await findStep(wizard, steps[3]);
        expect(within(wizard).getByText(sync.description)).toBeInTheDocument();
        expect(within(wizard).getByRole("status")).toHaveTextContent(
          sync.waiting,
        );
        expect(within(wizard).getByText(sync.imports)).toBeInTheDocument();
        expect(
          within(wizard).getByRole("link", { name: sync.importsLink }),
        ).toBeInTheDocument();
        expect(
          within(wizard).getByRole("button", { name: sync.done }),
        ).toBeInTheDocument();
      },
    );

    it.each(languages)(
      "given the app in $lng, when the first request and then the first data arrive, then the statuses are translated",
      async ({ lng, title, steps, token, connection, sync }) => {
        const i18n = await initI18n();
        await i18n.changeLanguage(lng);
        const user = setUpAdvancingTimers();
        fakeTokens();
        const fake = fakeAutomations([]);
        server.use(...fakeAuth({ user: member, signedIn: true }));
        renderRoute("/settings/health-auto-export");
        await user.click(await screen.findByRole("button", { name: title }));
        const wizard = await screen.findByRole("dialog", { name: title });
        await user.click(
          within(wizard).getByRole("button", { name: token.submit }),
        );
        await findStep(wizard, steps[1]);
        await user.click(
          within(wizard).getByRole("button", { name: connection.next }),
        );
        await findStep(wizard, steps[2]);
        await user.click(
          within(wizard).getByRole("button", { name: connection.next }),
        );
        await findStep(wizard, steps[3]);
        await waitFor(() => {
          expect(within(wizard).getByRole("status")).toHaveTextContent(
            sync.waiting,
          );
        });

        fake.replace([
          {
            ...metricsAutomation,
            lastRequestAt: afterNow(60),
            lastCompletedAt: afterNow(61),
          },
        ]);
        await advance(5_500);
        await waitFor(() => {
          expect(within(wizard).getByRole("status")).toHaveTextContent(
            sync.request,
          );
        });

        fake.replace([
          {
            ...metricsAutomation,
            lastRequestAt: afterNow(120),
            lastCompletedAt: afterNow(122),
            lastDataAt: afterNow(122),
          },
        ]);
        await advance(5_500);
        await waitFor(() => {
          expect(within(wizard).getByRole("status")).toHaveTextContent(
            sync.data,
          );
        });
      },
    );
  });
});
