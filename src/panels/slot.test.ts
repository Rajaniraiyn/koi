// The slot model: what every conversation's panels keep (the invariants), what is written of them and read back.
import { expect, test } from "nsh/test";
import type { DockAreaLayout } from "nsh/base";
import { previewHost } from "../preview";
import { emptySlot, isEmpty, kept, keyIn, settled, slotId, slotSchema, conversationKey } from "./slot";
import { groupsIn, keysOf } from "./layout";
import type { Panel } from "./kinds";

const host = previewHost({ name: "one" });
const other = previewHost({ name: "two" });
const where = { host, workspace: "/work", session: "s1" };
const files: Panel = { kind: "files" };
const terminal: Panel = { kind: "terminal", id: "t1" };

const withFiles = () => {
  const key = keyIn(where, files);
  const layout: DockAreaLayout = {
    center: { type: "split", axis: "horizontal", children: [{ type: "tabs", panels: [conversationKey] }, { type: "tabs", id: 3, panels: [key], activeIndex: 0 }] },
  };
  return { key, layout };
};

test("a slot is a machine's session or a new session's draft, and its panels' keys are its own", () => {
  expect(slotId(where)).not.toBe(slotId({ ...where, session: "s2" }));
  expect(slotId(where)).not.toBe(slotId({ ...where, host: other }));
  // A new session is told by its draft, so several wait in one workspace.
  expect(slotId({ host, workspace: "/work", draft: "a" })).not.toBe(slotId({ host, workspace: "/work", draft: "b" }));
  expect(keyIn(where, files)).not.toBe(keyIn({ ...where, session: "s2" }, files));
  expect(keyIn(where, terminal)).not.toBe(keyIn(where, { kind: "terminal", id: "t2" }));
  expect(keyIn(where, files)).toBe(keyIn({ ...where }, { kind: "files" }));
});

test("settling drops what has no panel (or no key), and puts the conversation back", () => {
  const { key, layout } = withFiles();
  // A key with no panel record: gone.
  const orphan = settled({ layout, panels: {} });
  expect(keysOf(orphan.layout)).toEqual([conversationKey]);
  // A panel without a key goes.
  expect(settled({ layout: emptySlot().layout, panels: { [key]: files } }).panels).toEqual({});
  // A layout that lost the conversation has it in the center again; the area's own left dock is never a slot's.
  const lost = settled({ layout: { center: { type: "tabs", panels: [] }, left: { layout: { type: "tabs", panels: ["x"] } } }, panels: {} });
  expect(keysOf(lost.layout)).toEqual([conversationKey]);
  expect(lost.layout.left).toBe(undefined);
  // A whole one is untouched.
  const whole = settled({ layout, panels: { [key]: files } });
  expect(whole.layout).toEqual(layout);
  expect(whole.panels[key]).toEqual(files);
});

test("what is kept reads back as it was: the tree, the panels; no ids of the area's", () => {
  const { key, layout } = withFiles();
  const page: Panel = { kind: "browser", url: "localhost:3000", id: "b1" };
  const browserKey = keyIn(where, page);
  const slot = settled({ layout: { center: { type: "split", axis: "vertical", children: [layout.center, { type: "tabs", id: 9, panels: [browserKey] }] } }, panels: { [key]: files, [browserKey]: page } });
  const written = JSON.parse(JSON.stringify(kept(slot)));
  const read = slotSchema.parse(written);
  expect(read.panels).toEqual(slot.panels);
  expect(keysOf(read.layout)).toEqual(keysOf(slot.layout));
  expect(read.layout.center.type === "split" && read.layout.center.axis).toBe("vertical");
  expect(JSON.stringify(read.layout)).not.toContain('"id":');
});

test("a slot kept with right and bottom docks reads back with every panel, beside the conversation in the one tree", () => {
  const terminal: Panel = { kind: "terminal", id: "t1" };
  const [filesKey, terminalKey] = [keyIn(where, files), keyIn(where, terminal)];
  const read = slotSchema.parse({
    layout: {
      center: { type: "tabs", id: 1, panels: [conversationKey] },
      right: { layout: { type: "tabs", id: 2, panels: [filesKey] }, size: 440, open: true },
      bottom: { layout: { type: "tabs", id: 3, panels: [terminalKey] }, size: 260, open: false },
    },
    panels: { [filesKey]: files, [terminalKey]: terminal },
  });
  expect(Object.keys(read.layout)).toEqual(["center"]);
  expect(groupsIn(read.layout.center).map((group) => group.panels)).toEqual([[conversationKey], [filesKey], [terminalKey]]);
  expect(read.layout.center.type === "split" && read.layout.center.axis).toBe("horizontal");
  expect(Object.keys(read.panels).sort()).toEqual([filesKey, terminalKey].sort());
});

test("a slot with only its conversation keeps nothing; a subagent keeps its call, not the turn it was opened from", () => {
  expect(isEmpty(emptySlot())).toBe(true);
  expect(kept(emptySlot())).toBe(undefined);
  const sub: Panel = { kind: "subagent", toolCallId: "call", turn: [{ id: "m", role: "assistant", parts: [] }] };
  const key = keyIn(where, sub);
  const written = kept({ layout: { center: { type: "tabs", panels: [conversationKey, key] } }, panels: { [key]: sub } });
  expect(written?.panels[key]).toEqual({ kind: "subagent", toolCallId: "call" });
});

test("what cannot be read is left out, and the layout is whole again: an unknown panel, a kept dock with no panel left", () => {
  const key = keyIn(where, files);
  const read = slotSchema.parse({
    layout: { center: { type: "tabs", panels: [conversationKey] }, right: { layout: { type: "tabs", panels: [key, "gone"] }, open: true } },
    panels: { [key]: { kind: "files" }, gone: { kind: "no-such-kind" } },
  });
  expect(keysOf(read.layout)).toEqual([conversationKey, key]);
  const empty = slotSchema.parse({
    layout: { center: { type: "tabs", panels: [conversationKey] }, right: { layout: { type: "tabs", panels: ["gone"] }, open: true } },
    panels: { gone: { kind: "no-such-kind" } },
  });
  expect(keysOf(empty.layout)).toEqual([conversationKey]);
  expect(slotSchema.safeParse({ layout: "nonsense", panels: {} }).success).toBe(false);
});
