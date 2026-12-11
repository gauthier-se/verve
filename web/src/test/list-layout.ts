import { afterEach, beforeEach, vi } from "vitest";

/** The height of an item of a list, gap included, in CSS pixels. */
const itemHeight = 60;

/**
 * The box of `element` as a browser would lay out a list, which jsdom does
 * not: each item below the previous one, an element inside an item taking
 * its box, and any other element an empty box. Transforms are left out, as
 * dnd-kit measures the items without them.
 */
function layoutRect(element: Element): DOMRect {
  const item = element.closest("li");
  const list = item?.parentElement;
  const index = item && list ? Array.from(list.children).indexOf(item) : -1;
  const top = index < 0 ? 0 : index * itemHeight;
  const height = index < 0 ? 0 : itemHeight - 8;
  const width = index < 0 ? 0 : 320;
  return {
    x: 0,
    y: top,
    top,
    left: 0,
    bottom: top + height,
    right: width,
    width,
    height,
    toJSON: () => ({}),
  };
}

/**
 * Lays out the items of every list one below the other during each test of
 * the calling file, so that the keyboard of a sortable list finds the item
 * above or below the one it moves.
 */
export function layOutLists() {
  beforeEach(() => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        return layoutRect(this);
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });
}
