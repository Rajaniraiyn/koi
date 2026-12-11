// The layout algebra: pure edits of a conversation's one tree that keep the ids of what they leave.
import { expect, test } from "nsh/test";
import type { DockAreaLayout } from "nsh/base";
import { appendBeside, folded, frontIn, groupsIn, keysOf, place, replace, reveal, topGroupsIn, without } from "./layout";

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
};
const alone: DockAreaLayout = { center: { type: "tabs", id: 7, panels: ["conversation"] } };

test("reveal shows a panel in its group; a panel not there is undefined", () => {
  expect(reveal(layout, "file:a")?.center).toEqual({ ...layout.center, children: [{ type: "tabs", id: 2, panels: ["conversation", "file:a"], activeIndex: 1 }, { type: "tabs", id: 3, panels: ["files"] }] });
  expect(reveal(layout, "plan")).toBe(undefined);
});

test("a panel opens beside the conversation: a split of its own, evenly, when it is alone; else a tab of the group next to it", () => {
  const split = place(alone, "plan", "conversation");
  expect(split.center).toEqual({ type: "split", axis: "horizontal", children: [{ type: "tabs", id: 7, panels: ["conversation"] }, { type: "tabs", panels: ["plan"] }] });
  // The next one joins it rather than splitting again.
  const joined = place(split, "terminal:t", "conversation");
  expect(groupsIn(joined.center).map((group) => group.panels)).toEqual([["conversation"], ["plan", "terminal:t"]]);
  expect(frontIn(joined.center)).toEqual(["conversation", "terminal:t"]);
  // Beside a group that already shares the conversation's tabs, the group after it takes it.
  expect(groupsIn(place(layout, "plan", "conversation").center).map((group) => group.panels)).toEqual([["conversation", "file:a"], ["files", "plan"]]);
  // With the conversation last, the group before it.
  const last: DockAreaLayout = { center: { type: "split", axis: "horizontal", children: [{ type: "tabs", panels: ["files"] }, { type: "tabs", panels: ["conversation"] }] } };
  expect(groupsIn(place(last, "plan", "conversation").center).map((group) => group.panels)).toEqual([["files", "plan"], ["conversation"]]);
  // A group under the conversation is not beside it: the panel splits the conversation's group instead.
  const under: DockAreaLayout = { center: { type: "split", axis: "vertical", children: [{ type: "tabs", panels: ["conversation"] }, { type: "tabs", panels: ["terminal:t"] }] } };
  expect(place(under, "plan", "conversation").center).toEqual({
    type: "split",
    axis: "vertical",
    children: [{ type: "split", axis: "horizontal", children: [{ type: "tabs", panels: ["conversation"] }, { type: "tabs", panels: ["plan"] }] }, { type: "tabs", panels: ["terminal:t"] }],
  });
  // Shown where it is rather than added again.
  expect(keysOf(place(layout, "files", "conversation"))).toEqual(keysOf(layout));
});

test("without keeps the shown tab where it can; appendBeside joins a panel's group", () => {
  expect(keysOf(without(layout, ["files"]))).toEqual(["conversation", "file:a"]);
  expect(topGroupsIn(appendBeside(layout, "files", "launcher:x").center).map((group) => group.panels)).toEqual([["conversation", "file:a"], ["files", "launcher:x"]]);
});

test("replace puts a panel in another's place, or shows it where it is open already", () => {
  expect(keysOf(replace(layout, "files", "plan"))).toEqual(["conversation", "file:a", "plan"]);
  const elsewhere = replace(layout, "files", "file:a");
  expect(keysOf(elsewhere)).toEqual(["conversation", "file:a"]);
  expect(frontIn(elsewhere.center)).toEqual(["file:a"]);
});

test("the panels a tree shows are each group's shown tab", () => {
  expect(frontIn(layout.center)).toEqual(["conversation", "files"]);
  expect(frontIn(reveal(layout, "file:a")?.center)).toEqual(["file:a", "files"]);
  expect(frontIn(undefined)).toEqual([]);
});

test("a layout kept with right and bottom docks folds them in beside the conversation, the right one over the bottom one", () => {
  const docked: DockAreaLayout = {
    center: { type: "tabs", panels: ["conversation"] },
    right: { layout: { type: "tabs", panels: ["files", "plan"], activeIndex: 1 }, size: 440, open: false },
    bottom: { layout: { type: "tabs", panels: ["terminal:t"] }, size: 260 },
    left: { layout: { type: "tabs", panels: ["parked"] }, open: false },
  };
  const tree = folded(docked, "conversation");
  expect(tree).toEqual({
    center: {
      type: "split",
      axis: "horizontal",
      children: [
        { type: "tabs", panels: ["conversation"] },
        { type: "split", axis: "vertical", children: [{ type: "tabs", panels: ["files", "plan"], activeIndex: 1 }, { type: "tabs", panels: ["terminal:t"] }] },
      ],
    },
  });
  // An empty dock goes; one dock is a group beside the conversation's.
  const one = folded({ center: alone.center, right: { layout: { type: "tabs", panels: [] } }, bottom: { layout: { type: "tabs", panels: ["terminal:t"] } } }, "conversation");
  expect(groupsIn(one.center).map((group) => group.panels)).toEqual([["conversation"], ["terminal:t"]]);
  // The conversation once moved into the right dock: the dock goes beside the whole center.
  const moved = folded({ center: { type: "tabs", panels: ["files"] }, right: { layout: { type: "tabs", panels: ["conversation"] } } }, "conversation");
  expect(moved.center).toEqual({ type: "split", axis: "horizontal", children: [{ type: "tabs", panels: ["files"] }, { type: "tabs", panels: ["conversation"] }] });
  // A tree alone is as it was.
  expect(folded(layout, "conversation")).toBe(layout);
});
