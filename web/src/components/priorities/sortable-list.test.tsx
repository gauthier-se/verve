import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { SortableList } from "@/components/priorities/sortable-list";
import { initI18n } from "@/i18n";
import { layOutLists } from "@/test/list-layout";

interface Item {
  id: number;
  name: string;
}

const items: Item[] = [
  { id: 4, name: "Withings" },
  { id: 8, name: "MyFitnessPal" },
  { id: 3, name: "Health" },
];

/** The list with its heading, which keeps the order of its last drop. */
function Harness() {
  const [ordered, setOrdered] = useState(items);
  return (
    <>
      <h2 id="sources-heading">Sources</h2>
      <SortableList
        aria-labelledby="sources-heading"
        items={ordered}
        itemName={(item) => item.name}
        onReorder={setOrdered}
        renderItem={(item) => <span>{item.name}</span>}
      />
    </>
  );
}

/** The names of the items of the list, in order. */
function itemNames() {
  const list = screen.getByRole("list", { name: "Sources" });
  return within(list)
    .getAllByRole("listitem")
    .map((item) => item.textContent);
}

/** The live region that announces each step of a move. */
function announcement() {
  return screen.getByRole("status");
}

layOutLists();

describe("sortable list", () => {
  it("given items, then each has a handle named after it, described by the keyboard instructions", () => {
    render(<Harness />);

    const handle = screen.getByRole("button", { name: "Move Withings" });
    expect(handle).toHaveAccessibleDescription(
      "Press Space to pick up the item, the arrow keys to move it, then Space to drop it, or Escape to cancel.",
    );
    expect(handle).toHaveAttribute("aria-roledescription", "sortable item");
    expect(itemNames()).toEqual(["Withings", "MyFitnessPal", "Health"]);
  });

  it("given the focus on a handle, when the user picks it up with Space, moves it down twice with the arrow keys and drops it with Space, then the order changes and each step is announced", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.tab();
    expect(screen.getByRole("button", { name: "Move Withings" })).toHaveFocus();

    await user.keyboard("[Space]");
    expect(announcement()).toHaveTextContent(
      "Picked up Withings, at position 1 of 3.",
    );

    await user.keyboard("[ArrowDown]");
    expect(announcement()).toHaveTextContent(
      "Withings moved to position 2 of 3.",
    );

    await user.keyboard("[ArrowDown]");
    expect(announcement()).toHaveTextContent(
      "Withings moved to position 3 of 3.",
    );

    await user.keyboard("[Space]");
    expect(announcement()).toHaveTextContent(
      "Withings dropped at position 3 of 3.",
    );
    expect(itemNames()).toEqual(["MyFitnessPal", "Health", "Withings"]);
    expect(screen.getByRole("button", { name: "Move Withings" })).toHaveFocus();
  });

  it("given an item picked up with the keyboard, when the user moves it up with the arrow keys and drops it, then it moves up", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    screen.getByRole("button", { name: "Move Health" }).focus();
    await user.keyboard("[Space][ArrowUp][Space]");

    expect(announcement()).toHaveTextContent(
      "Health dropped at position 2 of 3.",
    );
    expect(itemNames()).toEqual(["Withings", "Health", "MyFitnessPal"]);
  });

  it("given an item moved with the keyboard, when the user presses Escape, then the move is cancelled, announced, and the order stays", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    screen.getByRole("button", { name: "Move Withings" }).focus();
    await user.keyboard("[Space][ArrowDown][Escape]");

    expect(announcement()).toHaveTextContent(
      "Moving Withings was cancelled. It is back at position 1 of 3.",
    );
    expect(itemNames()).toEqual(["Withings", "MyFitnessPal", "Health"]);
  });

  describe("translations", () => {
    it.each([
      {
        lng: "en",
        handle: "Move Withings",
        roleDescription: "sortable item",
        instructions:
          "Press Space to pick up the item, the arrow keys to move it, then Space to drop it, or Escape to cancel.",
        pickedUp: "Picked up Withings, at position 1 of 3.",
        moved: "Withings moved to position 2 of 3.",
        dropped: "Withings dropped at position 2 of 3.",
        cancelled:
          "Moving Withings was cancelled. It is back at position 2 of 3.",
      },
      {
        lng: "fr",
        handle: "Déplacer Withings",
        roleDescription: "élément déplaçable",
        instructions:
          "Appuyez sur Espace pour saisir l'élément, sur les flèches pour le déplacer, puis sur Espace pour le déposer, ou sur Échap pour annuler.",
        pickedUp: "Vous avez saisi Withings, en position 1 sur 3.",
        moved: "Withings passe en position 2 sur 3.",
        dropped: "Vous avez déposé Withings en position 2 sur 3.",
        cancelled:
          "Déplacement de Withings annulé : retour en position 2 sur 3.",
      },
    ])(
      "given the app in $lng, then the handles, the instructions and each step of a move are announced translated",
      async ({
        lng,
        handle,
        roleDescription,
        instructions,
        pickedUp,
        moved,
        dropped,
        cancelled,
      }) => {
        const user = userEvent.setup();
        const i18n = await initI18n();
        await i18n.changeLanguage(lng);
        render(<Harness />);

        const withings = screen.getByRole("button", { name: handle });
        expect(withings).toHaveAccessibleDescription(instructions);
        expect(withings).toHaveAttribute(
          "aria-roledescription",
          roleDescription,
        );

        withings.focus();
        await user.keyboard("[Space]");
        expect(announcement()).toHaveTextContent(pickedUp);
        await user.keyboard("[ArrowDown]");
        expect(announcement()).toHaveTextContent(moved);
        await user.keyboard("[Space]");
        expect(announcement()).toHaveTextContent(dropped);

        // The handle of the item dropped has the focus again.
        await user.keyboard("[Space][ArrowDown][Escape]");
        expect(announcement()).toHaveTextContent(cancelled);
      },
    );
  });
});
