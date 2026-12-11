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

async function mirror(ids: string[], warm: number) {
  const scope = `mirror-warm-${generateId()}`;
  const store = sessionStore(scope, SessionStore.inMemory());
  await seedHeavy(store, ids, 10, 500);
  const pages: string[] = [];
  const host = createHost(scope, "desk", echoHarnesses, undefined, { ...store, page: (id, before) => (pages.push(`${id}:${before ?? "tail"}`), store.page(id, before)) });
  await host.ready;
  const [here, there] = loopback();
  serve(host, here, () => "token");
  return { remote: await connect(there, "token", { warm, idleChat: 40 }), pages };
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
