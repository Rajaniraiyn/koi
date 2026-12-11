import { expect, test } from "nsh/test";
import { createHost } from "../host";
import type { AgentChunk } from "../host/messages";
import { loopback } from "./loopback";
import { type Event, noViews, protocolVersion, type Remote, remoteNames } from "./protocol";
import { caller } from "./rpc";
import { serve } from "./serve";

test("a connection closed while waiting for the host never subscribes to it", async () => {
  const waiting = Promise.withResolvers<void>();
  const admitted = Promise.withResolvers<void>();
  const replied = Promise.withResolvers<void>();
  const host = createHost("desk", "desk");
  const [here, there] = loopback();
  let subscriptions = 0;
  serve({
    ...host,
    ready: waiting.promise,
    observe(listener) {
      subscriptions++;
      return host.observe(listener);
    },
  }, {
    ...here,
    send(text) {
      replied.resolve();
      here.send(text);
    },
  }, () => { admitted.resolve(); return "token"; });
  const { remote } = caller<Remote, Event>(there, remoteNames, () => {}, () => "Lost it");
  const hello = remote.hello("secret", null, protocolVersion).catch((error: Error) => error.message);
  await admitted.promise;
  there.close();
  expect(await hello).toBe("Lost it");
  waiting.resolve();
  await replied.promise;
  expect(subscriptions).toBe(0);
});

test("each forwarded chunk waits for the previous write to be accepted", async () => {
  const host = createHost("desk", "desk");
  const [here, there] = loopback();
  const first = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  const received: string[] = [];
  let writes = 0;
  serve({
    ...host,
    async resume() {
      return {
        messages: [],
        before: undefined,
        error: undefined,
        stream: new ReadableStream<AgentChunk>({
          start(stream) {
            stream.enqueue({ type: "text-delta", id: "t", delta: "first" });
            stream.enqueue({ type: "text-delta", id: "t", delta: "second" });
            stream.close();
          },
        }),
      };
    },
  }, {
    ...here,
    send(text) {
      const event = JSON.parse(text) as Event;
      if (event.event === "stream" && event.type === "chunk" && ++writes === 1) {
        return first.promise.then(() => here.send(text));
      }
      return here.send(text);
    },
  }, () => "token", { batch: 0 });
  const { remote } = caller<Remote, Event>(there, remoteNames, (event) => {
    if (event.event !== "stream") return;
    if (event.type === "end") finished.resolve();
    else if (event.chunk.type === "text-delta") received.push(event.chunk.delta);
  }, () => "Lost it");
  await remote.hello("secret", null, protocolVersion);
  expect((await remote.resume("session", "request", noViews)).streaming).toBe(true);
  expect(writes).toBe(1);
  expect(received).toEqual([]);
  first.resolve();
  await finished.promise;
  expect(received).toEqual(["first", "second"]);
  there.close();
});

for (const lost of ["chunk", "end"]) {
  test(`a lost stream ${lost} closes the connection and releases its chat`, async () => {
    const host = createHost("desk", "desk");
    const [here, there] = loopback();
    const disconnected = Promise.withResolvers<void>();
    there.onClose(disconnected.resolve);
    let released = false;
    let cancelled = false;
    serve({
      ...host,
      retainChat: () => () => { released = true; },
      async resume() {
        return {
          messages: [],
          before: undefined,
          error: undefined,
          stream: new ReadableStream<AgentChunk>({
            start(stream) {
              stream.enqueue({ type: "text-delta", id: "t", delta: "some output" });
              if (lost === "end") stream.close();
            },
            cancel() { cancelled = true; },
          }),
        };
      },
    }, {
      ...here,
      send(text) {
        const event = JSON.parse(text) as Event;
        if (event.event === "stream" && event.type === lost) return Promise.reject(new Error("Could not write"));
        return here.send(text);
      },
    }, () => "token");
    const { remote } = caller<Remote, Event>(there, remoteNames, () => {}, () => "Lost it");
    await remote.hello("secret", null, protocolVersion);
    const resume = remote.resume("session", "request", noViews).catch(() => {});
    await disconnected.promise;
    await resume;
    expect(released).toBe(true);
    if (lost === "chunk") expect(cancelled).toBe(true);
  });
}

test("a failed session list write closes the connection instead of leaving a stale mirror", async () => {
  const host = createHost("desk", "desk");
  const [here, there] = loopback();
  const disconnected = Promise.withResolvers<void>();
  there.onClose(disconnected.resolve);
  serve(host, {
    ...here,
    send(text) {
      if (JSON.parse(text).event === "upsert") throw new Error("Outgoing queue is full");
      return here.send(text);
    },
  }, () => "token");
  const { remote } = caller<Remote, Event>(there, remoteNames, () => {}, () => "Lost it");
  await remote.hello("secret", null, protocolVersion);
  await host.createSession("/work");
  await disconnected.promise;
});

test("a failed RPC reply prevents later calls while the socket closes", async () => {
  const host = createHost("desk", "desk");
  const [here, there] = loopback();
  const closing = Promise.withResolvers<void>();
  let dropReply = false;
  serve(host, {
    ...here,
    send(text) {
      if (dropReply && "id" in JSON.parse(text)) {
        dropReply = false;
        throw new Error("Outgoing queue is full");
      }
      return here.send(text);
    },
    close: closing.resolve, // The native socket may still deliver buffered requests while closing.
  }, () => "token");
  const { remote } = caller<Remote, Event>(there, remoteNames, () => {}, () => "Lost it");
  await remote.hello("secret", null, protocolVersion);
  dropReply = true;
  const first = remote.createSession("/work").catch(() => {});
  try {
    await closing.promise;
    await expect(remote.createSession("/other")).rejects.toThrow("The connection is closed");
    expect(host.sessions().map(({ workspace }) => workspace)).toEqual(["/work"]);
  } finally {
    there.close();
    await first;
  }
});


test("removeWorktree is available over sync", async () => {
  const host = createHost("desk", "desk") as any;
  const [here, there] = loopback();
  const removed: unknown[] = [];
  host.removeWorktree = async (path: string, opts?: { discard?: boolean }) => { removed.push({ path, opts }); return { removed: true }; };
  serve(host, here, () => "token");
  const { remote: rpc } = caller<Remote, Event>(there, remoteNames, () => {}, () => "Lost it");
  await rpc.hello("secret", null, protocolVersion);
  expect(await (rpc as any).removeWorktree("/tmp/wt", { discard: true })).toEqual({ removed: true });
  expect(removed).toEqual([{ path: "/tmp/wt", opts: { discard: true } }]);
  there.close();
});
