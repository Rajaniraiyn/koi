// The panels of every conversation, stored: each its own, kept for the next launch, gone with the session, carried from
// a draft to the session it became, each opened beside the conversation in one tree.
import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { previewHost } from "../preview";
import { sleep } from "../lib/sleep";
import { carryDraft, closePanelIn, conversationKey, forgetDraft, forgetSession, keyIn, newPanelId, openBeside, openPanelIn, panelsIn, type Panel } from "./index";
import { groupsIn, keysOf } from "./layout";
import { slotSchema } from "./slot";

const host = previewHost({ name: "stored" });
const a = { host, workspace: "/work", session: "a" };
const b = { host, workspace: "/work", session: "b" };
const files: Panel = { kind: "files" };

test("each conversation has its own panels, and the default until something is set up", () => {
  openPanelIn(a, files);
  openPanelIn(a, { kind: "plan" });
  expect(keysOf(panelsIn(a).layout)).toEqual([conversationKey, keyIn(a, files), keyIn(a, { kind: "plan" })]);
  expect(keysOf(panelsIn(b).layout)).toEqual([conversationKey]);
  expect(panelsIn(b).panels).toEqual({});
  // Another machine's session of the same id is another conversation.
  expect(keysOf(panelsIn({ ...a, host: previewHost({ name: "elsewhere" }) }).layout)).toEqual([conversationKey]);
  // The same panel opened in two is two panels.
  openPanelIn(b, files);
  expect(keyIn(a, files)).not.toBe(keyIn(b, files));
  expect(Object.keys(panelsIn(b).panels)).toEqual([keyIn(b, files)]);
});

test("a panel opens beside the conversation, in a group of its own and then as its tabs; closing them all leaves the conversation alone", () => {
  const where = { host, workspace: "/work", session: "beside" };
  const terminal: Panel = { kind: "terminal", id: newPanelId() };
  openPanelIn(where, files);
  openPanelIn(where, terminal);
  const groups = () => groupsIn(panelsIn(where).layout.center).map((group) => group.panels);
  expect(groups()).toEqual([[conversationKey], [keyIn(where, files), keyIn(where, terminal)]]);
  // No docks: the tree is the whole layout.
  expect(Object.keys(panelsIn(where).layout)).toEqual(["center"]);
  // Beside another tab, a new tab joins the group.
  const launcher: Panel = { kind: "launcher", id: newPanelId() };
  openBeside(where, keyIn(where, files), launcher);
  expect(groups()[1]).toContain(keyIn(where, launcher));
  for (const panel of [files, terminal, launcher]) closePanelIn(where, keyIn(where, panel));
  expect(keysOf(panelsIn(where).layout)).toEqual([conversationKey]);
});

test("the conversation never closes", () => {
  const where = { host, workspace: "/work", session: "centered" };
  closePanelIn(where, conversationKey);
  expect(keysOf(panelsIn(where).layout)).toEqual([conversationKey]);
});

test("what is set up is written for the next launch, and reads back as it was", async () => {
  const where = { host, workspace: "/work", session: "kept" };
  const page: Panel = { kind: "browser", url: "localhost:3000", id: "p1" };
  openPanelIn(where, page);
  openPanelIn(where, { kind: "terminal", id: "t9" });
  await sleep(700);
  const saved: Record<string, unknown> = JSON.parse((await Storage.getItem("panels")) ?? "{}");
  const entry = saved[`${host.id}\nkept`];
  expect(entry).toBeDefined();
  const read = slotSchema.parse(entry);
  expect(read.panels[keyIn(where, page)]).toEqual(page);
  expect(keysOf(read.layout)).toEqual(keysOf(panelsIn(where).layout));
  // A conversation with nothing set up is not kept.
  expect(saved[`${host.id}\nnever`]).toBe(undefined);
});

test("a deleted session's panels end with it and its slot is dropped", async () => {
  const where = { host, workspace: "/work", session: "doomed" };
  openPanelIn(where, files);
  await sleep(500);
  expect(JSON.parse((await Storage.getItem("panels")) ?? "{}")[`${host.id}\ndoomed`]).toBeDefined();
  forgetSession(host, "doomed", "/work");
  expect(panelsIn(where).panels).toEqual({});
  await sleep(500);
  expect(JSON.parse((await Storage.getItem("panels")) ?? "{}")[`${host.id}\ndoomed`]).toBe(undefined);
});

test("a new session's panels are its draft's until its first prompt makes it; then the session has them, the draft none", async () => {
  const draft = { host, workspace: "/work", draft: "d1" };
  const made = { host, workspace: "/work", session: "born" };
  openPanelIn(draft, files);
  openPanelIn(draft, { kind: "terminal", id: "t5" });
  // Not kept for another launch: the draft's id is made anew each time.
  await sleep(600);
  expect(Object.keys(JSON.parse((await Storage.getItem("panels")) ?? "{}")).some((name) => name.includes("new\nd1"))).toBe(false);
  carryDraft(host, "/work", "d1", made.session);
  expect(Object.values(panelsIn(made).panels).map((panel) => panel.kind).sort()).toEqual(["files", "terminal"]);
  expect(keysOf(panelsIn(made).layout)).toContain(keyIn(made, files));
  expect(panelsIn(draft).panels).toEqual({});
  // Opening Files again in the session shows the one it took, not a second.
  openPanelIn(made, files);
  expect(Object.values(panelsIn(made).panels).filter((panel) => panel.kind === "files").length).toBe(1);
  forgetDraft(host, "/work", "d1");
});
