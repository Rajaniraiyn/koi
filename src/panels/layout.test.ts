// The layout algebra: pure edits of a dock's layout that keep the ids of what they leave.
import { expect, test } from "nsh/test";
import type { DockAreaLayout } from "nsh/base";
import { append, appendBeside, identified, keysOf, regionOf, replace, reveal, show, topGroupsIn, without } from "./layout";

const size = () => 300;
/** The conversation and a file beside it in the center, a terminal in a closed bottom dock: every node with its id. */
const layout: DockAreaLayout = {
  center: {
    type: "split",
    id: 1,
    axis: "horizontal",
    children: [
      { type: "tabs", id: 2, panels: ["conversation", "file:a"], activeIndex: 0 },
      { type: "tabs", id: 3, panels: ["files"] },
    ],
  },
  bottom: { layout: { type: "tabs", id: 4, panels: ["terminal:t"] }, size: 200, open: false },
};

test("reveal shows a panel in its group and opens its dock; a panel not there is undefined", () => {
  const shown = reveal(layout, "file:a");
  expect(shown?.center).toEqual({ ...layout.center, children: [{ type: "tabs", id: 2, panels: ["conversation", "file:a"], activeIndex: 1 }, { type: "tabs", id: 3, panels: ["files"] }] });
  expect(reveal(layout, "terminal:t")?.bottom?.open).toBe(true);
  expect(reveal(layout, "plan")).toBe(undefined);
});

test("append adds after the first group's tabs, shown; a missing dock is made at its size", () => {
  expect(append(layout, "plan", "bottom", size).bottom).toEqual({ layout: { type: "tabs", id: 4, panels: ["terminal:t", "plan"], activeIndex: 1 }, size: 200, open: true });
  expect(append(layout, "plan", "right", size).right).toEqual({ layout: { type: "tabs", panels: ["plan"] }, size: 300 });
  expect(keysOf(append(layout, "plan", "center", size))).toEqual(["conversation", "file:a", "plan", "files", "terminal:t"]);
  // Shown where it is rather than added again.
  expect(keysOf(show(layout, "files", "right", size))).toEqual(keysOf(layout));
});

test("without keeps the shown tab where it can and closes a dock it empties; appendBeside joins a panel's group", () => {
  const closed = without(layout, ["files", "terminal:t"]);
  expect(keysOf(closed)).toEqual(["conversation", "file:a"]);
  expect(closed.bottom?.open).toBe(false);
  expect(regionOf(appendBeside(layout, "files", "launcher:x"), "launcher:x")).toBe("center");
  expect(topGroupsIn(appendBeside(layout, "files", "launcher:x").center).map((group) => group.panels)).toEqual([["conversation", "file:a"], ["files", "launcher:x"]]);
});

test("replace puts a panel in another's place, or shows it where it is open already", () => {
  expect(keysOf(replace(layout, "files", "plan"))).toEqual(["conversation", "file:a", "plan", "terminal:t"]);
  const elsewhere = replace(layout, "files", "terminal:t");
  expect(keysOf(elsewhere)).toEqual(["conversation", "file:a", "terminal:t"]);
  expect(elsewhere.bottom?.open).toBe(true);
});

test("a layout the area reported has every id; one the app added a group to has not", () => {
  expect(identified(layout)).toBe(true);
  expect(identified(append(layout, "plan", "right", size))).toBe(false);
  expect(identified({ center: { type: "tabs", panels: ["conversation"] } })).toBe(false);
});
