import { expect, test } from "nsh/test";
import type { Host } from "../host";
import { locateRun } from "./locate";
import { syntheticSession } from "./synthetic";

const store = syntheticSession(600);
/** A host whose chat holds the last 48 messages and whose store has the rest in pages, counting reads. */
function host() {
  const reads: number[] = [];
  const first = store.length - 48;
  const fake: Pick<Host, "chat" | "historyBefore" | "history"> = {
    chat: () => ({ messages: store.slice(first), status: "ready", error: undefined }),
    historyBefore: () => first,
    async history(_session, before = first) {
      reads.push(before);
      const start = Math.max(0, before - 48);
      return { messages: store.slice(start, before), before: start > 0 ? start : undefined };
    },
  };
  return { host: fake as Host, reads };
}

test("a run in the chat is found with no read", async () => {
  const { host: fake, reads } = host();
  const holder = store.slice(-48).find((message) => message.parts.some((part) => part.type === "data-subagent"));
  const run = holder?.parts.find((part) => part.type === "data-subagent");
  const found = await locateRun(fake, "s", run?.type === "data-subagent" && run.id ? run.id : "");
  expect(found?.[0]).toBe(holder);
  expect(reads.length).toBe(0);
});

test("a run in a page the window let go of is read from the store", async () => {
  const { host: fake, reads } = host();
  const found = await locateRun(fake, "s", "m10r1");
  expect(found?.[0].id).toBe("m10a");
  expect(reads.length).toBeGreaterThan(0);
});

test("a run that is nowhere is not found, within the page limit", async () => {
  const { host: fake, reads } = host();
  expect(await locateRun(fake, "s", "missing", 3)).toBeUndefined();
  expect(reads.length).toBe(3);
});
