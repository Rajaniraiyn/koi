import { generateId } from "ai";
import { SessionStore } from "koi-store";
import { expect, test } from "nsh/test";
import { createHost } from "../host";
import { seedHeavy } from "../host/long-sessions";
import { sessionStore } from "../host/session-store";
import { connect } from "./connect";
import { loopback } from "./loopback";
import { serve } from "./serve";
import { echoHarnesses, until } from "./testing";

async function mirror(ids: string[], warm: number, heldBytes?: number) {
  const scope = `mirror-warm-${generateId()}`;
  const store = sessionStore(scope, SessionStore.inMemory());
  await seedHeavy(store, ids, 10, 500);
  const pages: string[] = [];
  const host = createHost(scope, "desk", echoHarnesses, undefined, { ...store, page: (id, before) => (pages.push(`${id}:${before ?? "tail"}`), store.page(id, before)) });
  await host.ready;
  const [here, there] = loopback();
  serve(host, here, () => "token");
  return { remote: await connect(there, "token", { warm, idleChat: 40, heldBytes }), pages };
}

test("a mirror keeps the tails it left and paints one again from memory", async () => {
  const { remote, pages } = await mirror(["a", "b", "c"], 2);
  try {
    const release = remote.retainChat("a");
    const chat = remote.chat("a");
    await until(() => chat.messages.length > 0);
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    // Shown again: the same chat holds its messages on the first read, before the host answers anything.
    const again = remote.retainChat("a");
    expect(remote.chat("a")).toBe(chat);
    expect(chat.messages.length).toBe(20);
    again();
    // The host's own copy was warm too: the store was read once.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(pages).toEqual(["a:tail"]);
  } finally {
    remote.close();
  }
});

test("a mirror's kept tails are bounded, and prefetching loads one without a view", async () => {
  const { remote } = await mirror(["a", "b", "c"], 1);
  try {
    remote.prefetchChat?.("b");
    await new Promise((resolve) => setTimeout(resolve, 100));
    // Loaded with no view.
    const b = remote.chat("b");
    expect(b.messages.length).toBe(20);
    // Left, it is kept (one is the bound); another left after it takes its place.
    await new Promise((resolve) => setTimeout(resolve, 100));
    remote.prefetchChat?.("c");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(remote.chat("b")).not.toBe(b);
  } finally {
    remote.close();
  }
});

test("a mirror's kept tails are capped in bytes as well as in number", async () => {
  // Three chats of 20 messages fit the count (warm 3); a cap of about one and a half of them keeps the latest only.
  const probe = await mirror(["a"], 3);
  const sized = probe.remote.retainChat("a");
  const one = probe.remote.chat("a");
  await until(() => one.messages.length > 0);
  const bytes = JSON.stringify(one.messages).length;
  sized();
  probe.remote.close();

  const { remote } = await mirror(["a", "b", "c"], 3, Math.round(bytes * 1.5));
  try {
    const chats = [];
    for (const id of ["a", "b", "c"]) {
      const release = remote.retainChat(id);
      const chat = remote.chat(id);
      await until(() => chat.messages.length > 0);
      chats.push(chat);
      release();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    // a and b were left for c: only the one left last fits.
    expect(remote.chat("c")).toBe(chats[2]);
    expect(remote.chat("a")).not.toBe(chats[0]);
    expect(remote.chat("b")).not.toBe(chats[1]);
  } finally {
    remote.close();
  }
});

test("out of sight a mirror keeps one parked chat within the wire's away budget, and the chat a view holds stays whole", async () => {
  const { remote } = await mirror(["a", "b", "c", "d"], 4);
  try {
    const shown = remote.retainChat("d");
    const open = remote.chat("d");
    await until(() => open.messages.length > 0);
    for (const id of ["a", "b", "c"]) {
      const release = remote.retainChat(id);
      const chat = remote.chat(id);
      await until(() => chat.messages.length > 0);
      release();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const before = remote.parked();
    expect(before.chats).toBe(3);

    remote.rest(true);
    const after = remote.parked();
    console.log(`AWAY mirror parked: ${before.chats} chats, ${before.bytes} B -> ${after.chats}, ${after.bytes} B`);
    expect(after.chats).toBe(1);
    expect(after.bytes).toBeLessThan(before.bytes / 2);
    // The one held by a view is untouched; the newest left is the one parked.
    expect(remote.chat("d")).toBe(open);
    expect(open.messages.length).toBe(20);
    expect(remote.leases().chats).toBe(1);

    // Shown again: a chat that went is fetched anew by the view that shows it, in one resume.
    remote.rest(false);
    const again = remote.retainChat("a");
    const reread = remote.chat("a");
    await until(() => reread.messages.length === 20);
    again();
    shown();
  } finally {
    remote.close();
  }
});
