import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { previewHost } from "../preview";
import { draftOf, setDraft } from "./drafts";

const local = previewHost();
const stored = async () => JSON.parse((await Storage.getItem("drafts")) ?? "{}");
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

test("a draft is kept a beat after the last keystroke, and a cleared one at once", async () => {
  setDraft(local, "s1", "hel");
  setDraft(local, "s1", "hello");
  setDraft(local, "s2", "other");
  expect(draftOf(local, "s1")).toBe("hello");
  expect(await stored()).toEqual({});
  await pause(450);
  expect(await stored()).toEqual({ [`${local.id}\ns1`]: "hello", [`${local.id}\ns2`]: "other" });
  setDraft(local, "s1", "");
  await pause(20);
  expect(await stored()).toEqual({ [`${local.id}\ns2`]: "other" });
  expect(draftOf(local, "s1")).toBe("");
});
