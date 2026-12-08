import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { previewHost } from "../preview";
import { discardDraft, discardDraftsIn, draftOf, hasDraft, holdDraft, isLarge, moveDraft, newDraftKey, newDrafts, previewOf, setDraft } from "./drafts";
import { setAttachments } from "./files";

const local = previewHost();
const stored = async () => JSON.parse((await Storage.getItem("drafts")) ?? "{}");
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const file = { mediaType: "image/png", data: "AAAA", name: "a.png" };

test("a draft is kept a beat after the last keystroke, and a cleared one at once", async () => {
  setDraft(local, "s1", "hel");
  setDraft(local, "s1", "hello");
  setDraft(local, "s2", "other");
  expect(draftOf(local, "s1")).toBe("hello");
  expect(await stored()).toEqual({});
  await pause(450);
  const kept = await stored();
  expect(Object.keys(kept).sort()).toEqual([`${local.id}\ns1`, `${local.id}\ns2`]);
  expect(kept[`${local.id}\ns1`]).toMatchObject({ text: "hello" });
  setDraft(local, "s1", "");
  await pause(20);
  expect(Object.keys(await stored())).toEqual([`${local.id}\ns2`]);
  expect(draftOf(local, "s1")).toBe("");
  discardDraft(local, "s2");
});

test("new-conversation drafts list per machine, newest typed first; empty and whitespace ones never list", async () => {
  const other = previewHost({ name: "other" });
  setDraft(local, newDraftKey("a"), "first idea\nsecond line", "/work");
  await pause(5);
  setDraft(local, newDraftKey("b"), "later idea", "/work");
  setDraft(local, newDraftKey("blank"), "   \n", "/work");
  setDraft(local, newDraftKey("gone"), "x", "/work");
  setDraft(local, newDraftKey("gone"), "", "/work");
  setDraft(local, "a session", "typed in a session", "/work");
  setDraft(other, newDraftKey("c"), "elsewhere", "/theirs");
  expect(newDrafts(local).map((draft) => [draft.id, draft.path, draft.text])).toEqual([
    ["b", "/work", "later idea"],
    ["a", "/work", "first idea\nsecond line"],
  ]);
  expect(newDrafts(other).map((draft) => draft.id)).toEqual(["c"]);
  expect(hasDraft(local, newDraftKey("blank"))).toBe(false);
  for (const draft of [...newDrafts(local), ...newDrafts(other)]) discardDraft(draft.host, draft.key);
  discardDraft(local, "a session");
});

test("a draft kept in a workspace says so; typing on keeps it there, and files alone make a draft", () => {
  const key = newDraftKey("files");
  setAttachments(local, key, [file]);
  setDraft(local, key, "", "/work");
  expect(newDrafts(local).map((draft) => [draft.id, draft.files, previewOf(draft)])).toEqual([["files", 1, "1 attachment"]]);
  setDraft(local, key, "look at this");
  expect(newDrafts(local)[0]).toMatchObject({ path: "/work", files: 1, text: "look at this" });
  expect(isLarge(newDrafts(local)[0])).toBe(true);
  setAttachments(local, key, []);
  setDraft(local, key, "");
  expect(newDrafts(local)).toEqual([]);
});

test("discarding drops text and files; a workspace's drafts go with it; a large draft is told from a short one", () => {
  setDraft(local, newDraftKey("x"), "short", "/a");
  setDraft(local, newDraftKey("y"), "other workspace", "/b");
  setDraft(local, newDraftKey("z"), "a".repeat(300), "/a");
  expect(isLarge({ text: "short", files: 0 })).toBe(false);
  expect(isLarge(newDrafts(local).find((draft) => draft.id === "z") ?? { text: "", files: 0 })).toBe(true);
  discardDraftsIn(local, "/a");
  expect(newDrafts(local).map((draft) => draft.id)).toEqual(["y"]);
  discardDraft(local, newDraftKey("y"));
  expect(newDrafts(local)).toEqual([]);
});

test("a draft being promoted is not listed, and is again if the send fails", () => {
  const key = newDraftKey("send");
  setDraft(local, key, "ship it", "/work");
  const release = holdDraft(local, key);
  expect(newDrafts(local)).toEqual([]);
  release();
  expect(newDrafts(local).map((draft) => draft.id)).toEqual(["send"]);
  discardDraft(local, key);
});

test("moving a draft keeps its text and files, to another workspace or machine", () => {
  const other = previewHost({ name: "moved" });
  const key = newDraftKey("move");
  setDraft(local, key, "carry me", "/a");
  setAttachments(local, key, [file]);
  moveDraft(local, local, key, "/b");
  expect(newDrafts(local).map((draft) => [draft.path, draft.text])).toEqual([["/b", "carry me"]]);
  moveDraft(local, other, key, "/c");
  expect(newDrafts(local)).toEqual([]);
  expect(newDrafts(other).map((draft) => [draft.path, draft.text, draft.files])).toEqual([["/c", "carry me", 1]]);
  discardDraft(other, key);
});
