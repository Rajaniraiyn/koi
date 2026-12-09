import { expect, test } from "nsh/test";
import { z } from "zod";
import { defineHarness, finishTurn, noHostTools, startTurn, subagentPart, type Emit, type PromptTurnOptions } from "../harness/define";
import { createNshSandbox } from "../harness/sandbox";
import { idleReleaseMs, idleReleaseOption } from "../harness/settings";
import { echo, echoHarnesses } from "../harness/echo";
import { until } from "../sync/testing";
import { createHost } from ".";
import { agents } from "./agents";
import { Chat } from "./chat-state";
import { harnessTransport } from "./transport";

/** A harness that keeps what the host does to it: starts (and what each resumed from), closes, turns, and the modes it was set to. */
function fixture() {
  const seen = {
    starts: [] as (number | undefined)[],
    closes: 0,
    prompts: [] as PromptTurnOptions[],
    modes: [] as string[],
    /** A turn waits for this while it is set. */
    hold: undefined as Promise<void> | undefined,
    emit: undefined as Emit | undefined,
    unprompted: undefined as ((part: Parameters<Emit>[0]) => void) | undefined,
    /** The next turn starts a background run, which goes on after it. */
    spawn: false,
  };
  const harness = defineHarness("idle-fixture", (_start, resumed: { turns: number } | undefined, events) => {
    let turns = resumed?.turns ?? 0;
    seen.starts.push(resumed?.turns);
    seen.unprompted = events.unprompted.part;
    return {
      async promptTurn(options) {
        turns++;
        seen.prompts.push(options);
        startTurn(options, "fixture");
        if (seen.spawn) options.emit(subagentPart("bg", { status: "running", background: true, startedAt: Date.now(), description: "Audit" }));
        options.emit({ type: "text-start", id: "t" });
        options.emit({ type: "text-delta", id: "t", delta: "ok" });
        options.emit({ type: "text-end", id: "t" });
        const hold = seen.hold;
        const done = (async () => {
          await hold;
          finishTurn(options.emit, { unified: "stop", raw: "stop" });
        })();
        return { done, submitToolApproval: async () => {}, submitToolResult: noHostTools };
      },
      setPermissionMode: (mode) => void seen.modes.push(mode),
      state: () => ({ turns }),
      close: () => void seen.closes++,
    };
  }, {
    lifecycleStateSchema: z.object({ turns: z.number() }),
    permissionModes: [{ id: "plan", label: "Plan", description: "Plans first" }],
  });
  return { harness, seen };
}

/** A session's transport over `harness` with a short grace, driven as `sessions.ts` does: `releaseTurn` once a turn is over. */
function session(harness: ReturnType<typeof fixture>["harness"], extra: { idleMs?: () => number | undefined; idle?: () => boolean } = {}) {
  const resumes: unknown[] = [];
  const transport = harnessTransport(harness, { sandboxSession: createNshSandbox({ workDir: "/" }), sessionWorkDir: "/work" }, {
    id: "s",
    settings: () => ({ model: "m1", permissionMode: "plan", options: { depth: "deep" } }),
    idleMs: () => 30,
    onTitle: () => {},
    onTurn: () => {},
    onResumeState: (state) => void resumes.push(state.data),
    ...extra,
  });
  const chat = new Chat("s", transport, () => {}, 0);
  const send = async (text: string) => {
    await chat.sendMessage({ text });
    transport.releaseTurn();
  };
  return { transport, chat, send, resumes };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("an idle session's agent process closes after the grace and the next prompt resumes it with the same settings and transcript", async () => {
  const { harness, seen } = fixture();
  const { transport, chat, send, resumes } = session(harness);
  await send("one");
  expect(transport.open).toBe(true);
  await until(() => seen.closes === 1);
  expect(transport.open).toBe(false);
  expect(resumes.at(-1)).toEqual({ turns: 1 });
  // The chat is the host's: the transcript is intact, and the next turn starts a new process from the agent's own continuation.
  expect(chat.messages.length).toBe(2);
  await send("two");
  expect(seen.starts).toEqual([undefined, 1]);
  expect(chat.messages.length).toBe(4);
  // The model, mode and options ride with every turn: nothing of them lived in the closed process.
  expect(seen.prompts.map(({ model, options }) => [model, options])).toEqual([["m1", { depth: "deep" }], ["m1", { depth: "deep" }]]);
  expect(seen.modes).toEqual(["plan", "plan"]);
  await until(() => seen.closes === 2);
});

test("a session is never released while a turn streams, and is once it ends", async () => {
  const { harness, seen } = fixture();
  const { transport, send } = session(harness);
  const release = Promise.withResolvers<void>();
  seen.hold = release.promise;
  const sent = send("long");
  await until(() => seen.prompts.length === 1);
  await wait(120);
  expect(seen.closes).toBe(0);
  expect(transport.running()).toBe(true);
  // An immediate release asks too, and is refused while the turn runs.
  transport.releaseNow();
  await wait(20);
  expect(seen.closes).toBe(0);
  release.resolve();
  await sent;
  await until(() => seen.closes === 1);
});

test("a session with a prompt queued or about to start is not released", async () => {
  const { harness, seen } = fixture();
  let idle = false;
  const { transport, send } = session(harness, { idle: () => idle });
  await send("one");
  await wait(120);
  expect(seen.closes).toBe(0);
  idle = true;
  // Whatever ends the need asks again: here the queue's last prompt's turn does.
  transport.releaseTurn();
  await until(() => seen.closes === 1);
});

test("a background run keeps the process, and its end lets it go", async () => {
  const { harness, seen } = fixture();
  const { send, transport } = session(harness);
  seen.spawn = true;
  await send("one");
  expect(transport.background()).toBe(true);
  await wait(120);
  expect(seen.closes).toBe(0);
  seen.unprompted?.(subagentPart("bg", { status: "done", background: true, startedAt: Date.now(), endedAt: Date.now(), result: "ok" }));
  await until(() => seen.closes === 1);
});

test("a delegated outcome the agent has not been told keeps the process until the wake turn has run", async () => {
  const { harness, seen } = fixture();
  const { transport, chat, send } = session(harness);
  await send("one");
  await until(() => seen.closes === 1);
  // The child ended while the process was closed: the host wakes the agent (a new process, resumed), then lets it go again.
  transport.delegatedEnded({ toolCallId: "task", name: "Audit", status: "done", report: "fine", machine: "this machine" });
  await until(() => seen.prompts.length === 2 && chat.status === "ready");
  transport.releaseTurn();
  expect(seen.starts).toEqual([undefined, 1]);
  await until(() => seen.closes === 2);
});

test("a delivered delegated child's process closes at once, and never where the grace is off", async () => {
  const delivered = fixture();
  const child = session(delivered.harness, { idleMs: () => 60_000 });
  await child.send("task");
  expect(delivered.seen.closes).toBe(0);
  child.transport.releaseNow();
  await until(() => delivered.seen.closes === 1);

  const never = fixture();
  const kept = session(never.harness, { idleMs: () => undefined });
  await kept.send("task");
  kept.transport.releaseNow();
  await wait(120);
  expect(never.seen.closes).toBe(0);
  expect(kept.transport.open).toBe(true);
  // Closing the session (the app quitting) still ends it.
  kept.transport.close();
  await until(() => never.seen.closes === 1);
});

test("the grace is a harness option: blank is five minutes, zero never", () => {
  expect(idleReleaseMs({})).toBe(5 * 60_000);
  expect(idleReleaseMs({ [idleReleaseOption.id]: 2 })).toBe(2 * 60_000);
  expect(idleReleaseMs({ [idleReleaseOption.id]: 0 })).toBeUndefined();
  for (const { harness } of Object.values(agents)) expect(harness.options?.some(({ id }) => id === idleReleaseOption.id)).toBe(true);
});

test("closing the host's agents ends every session's process", async () => {
  let destroyed = 0;
  const harness = {
    ...echo,
    async doStart(options: Parameters<typeof echo.doStart>[0]) {
      const opened = await echo.doStart(options);
      return { ...opened, async doDestroy() { await opened.doDestroy(); destroyed++; } };
    },
  };
  const host = createHost("quit-test", "desk", { ...echoHarnesses, "claude-code": { harness } });
  const first = await host.createSession("/work");
  const second = await host.createSession("/work");
  try {
    for (const id of [first, second]) {
      await host.send(id, "/exit");
      await until(() => host.chat(id).status === "ready" && host.chat(id).messages.length === 2);
    }
    expect(destroyed).toBe(0);
    host.closeAgents();
    await until(() => destroyed === 2);
  } finally {
    await host.removeSession(first);
    await host.removeSession(second);
  }
});
