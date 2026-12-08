// The slot model: what every conversation's panels keep (the invariants), what is written of them and read back.
import { expect, test } from "nsh/test";
import type { DockAreaLayout } from "nsh/base";
import { previewHost } from "../preview";
import { emptySlot, isEmpty, kept, keyIn, settled, slotId, slotSchema, conversationKey } from "./slot";
import { keysOf } from "./layout";
import type { Panel } from "./kinds";

const host = previewHost({ name: "one" });
const other = previewHost({ name: "two" });
const where = { host, workspace: "/work", session: "s1" };
const files: Panel = { kind: "files" };
const terminal: Panel = { kind: "terminal", id: "t1" };

const withFiles = () => {
  const key = keyIn(where, files);
  const layout: DockAreaLayout = {
    center: { type: "tabs", panels: [conversationKey] },
    right: { layout: { type: "tabs", id: 3, panels: [key], activeIndex: 0 }, size: 380, open: true },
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

test("settling drops what has no panel (or no key), closes a dock left empty, and puts the conversation back", () => {
  const { key, layout } = withFiles();
  // A key with no panel record: gone with its dock closed, not shown empty.
  const orphan = settled({ layout, panels: {} });
  expect(keysOf(orphan.layout)).toEqual([conversationKey]);
  expect(orphan.layout.right?.open).toBe(false);
  // A panel without a key goes.
  expect(settled({ layout: emptySlot().layout, panels: { [key]: files } }).panels).toEqual({});
  // A layout that lost the conversation has it in the center again; the area's own left dock is never a slot's.
  const lost = settled({ layout: { center: { type: "tabs", panels: [] }, left: { layout: { type: "tabs", panels: ["x"] } } }, panels: {} });
  expect(keysOf(lost.layout)).toEqual([conversationKey]);
  expect(lost.layout.left).toBe(undefined);
  // A whole one is untouched.
  const whole = settled({ layout, panels: { [key]: files } });
  expect(whole.layout.right?.open).toBe(true);
  expect(whole.panels[key]).toEqual(files);
});

test("what is kept reads back as it was: the layout, the panels, a dock's size and open state; no ids of the area's", () => {
  const { key, layout } = withFiles();
  const split: Panel = { kind: "browser", url: "localhost:3000", id: "b1" };
  const browserKey = keyIn(where, split);
  const slot = { layout: { ...layout, bottom: { layout: { type: "tabs" as const, id: 9, panels: [browserKey] }, size: 200, open: false } }, panels: { [key]: files, [browserKey]: split } };
  const written = JSON.parse(JSON.stringify(kept(slot)));
  const read = slotSchema.parse(written);
  expect(read.panels).toEqual(slot.panels);
  expect(read.layout.right?.size).toBe(380);
  expect(read.layout.bottom?.open).toBe(false);
  expect(keysOf(read.layout)).toEqual(keysOf(slot.layout));
  expect(JSON.stringify(read.layout)).not.toContain('"id":');
});

test("a slot with only its conversation keeps nothing; a subagent keeps its call, not the turn it was opened from", () => {
  expect(isEmpty(emptySlot())).toBe(true);
  expect(kept(emptySlot())).toBe(undefined);
  const sub: Panel = { kind: "subagent", toolCallId: "call", turn: [{ id: "m", role: "assistant", parts: [] }] };
  const key = keyIn(where, sub);
  const written = kept({ layout: { center: { type: "tabs", panels: [conversationKey] }, right: { layout: { type: "tabs", panels: [key] } } }, panels: { [key]: sub } });
  expect(written?.panels[key]).toEqual({ kind: "subagent", toolCallId: "call" });
});

test("what cannot be read is left out, and the layout is whole again: an unknown panel, a restored dock with no panel left", () => {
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
  // Open with nothing in it would show blank; it is closed.
  expect(empty.layout.right?.open).toBe(false);
  expect(slotSchema.safeParse({ layout: "nonsense", panels: {} }).success).toBe(false);
});
