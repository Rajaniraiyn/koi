// Stage 6: a mirror's leases are its views'. The steps of a run stream to a device only while a view of that run is held, the
// live output of a tool call only while its row is open, and what waits on the user (needs) whatever is followed.
import { signal } from "nsh";
import { expect, test } from "nsh/test";
import { defineHarness, finishTurn, nestUnder, noHostTools, startTurn, subagentPart } from "../harness/define";
import { createHost, type Host } from "../host";
import { pendingOf } from "../host/chat-index";
import { type AgentChunk, type AgentMessage, parentOf } from "../host/messages";
import { useChatLease, useOutputLease, useRunLease } from "../conversation/scope";
import { deferred } from "../lib/deferred";
import { sleep } from "../lib/sleep";
import { type Admit, type Channel, connect, serve } from ".";
import { loopback } from "./loopback";
import { type Event, noViews, protocolVersion, type Remote, remoteNames } from "./protocol";
import { caller } from "./rpc";
import { until } from "./testing";

const admit: Admit = () => "token";

/**
 * A harness whose turn is a main agent and `runs` subagents (`r0`...), each saying `words` words per round and, in the
 * round after the last, one of them (`r3`) asking for approval. Each round waits on its gate, so a test sets the pace.
 */
function busy(runs: number, rounds: number, words = 4, pace = 0) {
  const gates = Array.from({ length: rounds + 2 }, () => deferred<void>());
  const harness = defineHarness("busy", () => ({
    async promptTurn(options) {
      startTurn(options, "busy");
      const { emit } = options;
      const done = (async () => {
        for (let run = 0; run < runs; run++) {
          emit({ type: "tool-call", toolCallId: `r${run}`, toolName: "Agent", input: JSON.stringify({ description: `Task ${run}` }), providerExecuted: true });
          emit(subagentPart(`r${run}`, { status: "running", prompt: `Task ${run}` }));
        }
        for (let round = 0; round < rounds; round++) {
          await gates[round].promise;
          emit({ type: "text-start", id: `m${round}` });
          emit({ type: "text-delta", id: `m${round}`, delta: `main ${round} ` });
          emit({ type: "text-end", id: `m${round}` });
          for (let run = 0; run < runs; run++) {
            const id = `w${run}-${round}`;
            emit(nestUnder({ type: "text-start", id }, `r${run}`));
            for (let word = 0; word < words; word++) {
              emit(nestUnder({ type: "text-delta", id, delta: `r${run} round ${round} word ${word} ` }, `r${run}`));
              if (pace) await sleep(pace);
            }
            emit(nestUnder({ type: "text-end", id }, `r${run}`));
          }
        }
        await gates[rounds].promise;
        emit(nestUnder({ type: "tool-call", toolCallId: "ask", toolName: "bash", input: JSON.stringify({ command: "rm -rf build" }), providerExecuted: true }, "r3"));
        emit({ type: "tool-approval-request", approvalId: "ask", toolCallId: "ask" });
        emit({ type: "text-start", id: "last" });
        emit({ type: "text-delta", id: "last", delta: "main last" });
        emit({ type: "text-end", id: "last" });
        await gates[rounds + 1].promise;
        finishTurn(emit, { unified: "stop", raw: "stop" });
      })();
      return { done, submitToolApproval: async () => {}, submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }));
  return { harnesses: { "claude-code": { harness }, codex: { harness } }, gates };
}

/** What the host wrote as stream frames: each chunk, the frames and their bytes. */
function counted(channel: Channel) {
  const chunks: AgentChunk[] = [];
  const sent = { frames: 0, bytes: 0, from: 0, to: 0 };
  const server: Channel = {
    ...channel,
    send(text) {
      const json: unknown = JSON.parse(text);
      if (json && typeof json === "object" && "event" in json && json.event === "stream") {
        const now = Date.now();
        sent.from ||= now;
        sent.to = now;
        sent.frames++;
        sent.bytes += new TextEncoder().encode(text).length;
        if ("chunk" in json) chunks.push(json.chunk as AgentChunk);
      }
      return channel.send(text);
    },
  };
  /** The words runs said, by run, as the host sent them. */
  const said = (run?: string) => chunks.filter((chunk) => chunk.type === "text-delta" && (run ? chunk.delta.startsWith(`${run} `) : chunk.delta.startsWith("r"))).length;
  return { server, chunks, sent, said };
}

async function stage(runs: number, rounds: number, options: { batch?: number; words?: number; pace?: number } = {}) {
  const script = busy(runs, rounds, options.words, options.pace);
  const host = createHost("desk", "desk", script.harnesses);
  const [here, there] = loopback();
  const wire = counted(here);
  serve(host, wire.server, admit, { batch: options.batch });
  const mirror = await connect(there, "token");
  await mirror.addWorkspace("/work");
  const session = await mirror.createSession("/work");
  const chat = mirror.chat(session);
  return { ...script, ...wire, host, mirror, session, chat, close: () => mirror.close() };
}

/** `read()` once it has not changed for a moment: what the host sent has all arrived. */
async function quiet(read: () => number) {
  for (let last = -1, same = 0; same < 4; await sleep(15)) {
    const now = read();
    same = now === last ? same + 1 : 0;
    last = now;
  }
  return read();
}

/** The reply's steps by run, as a mirror holds them. */
const stepsOf = (messages: AgentMessage[], run: string) =>
  messages.flatMap((message) => message.parts).filter((part) => part.type === "text" && parentOf(part) === run).length;
const lastRun = (chat: { messages: AgentMessage[] }) => chat.messages.at(-1)?.parts ?? [];

test("a mirror streams a run's steps only while a view of that run is held, and counts its leases", async () => {
  const { gates, mirror, session, chat, said, close } = await stage(10, 5);
  const conversation = mirror.retainChat(session);
  expect(mirror.leases()).toEqual({ chats: 1, runs: 0, outputs: 0 });
  await mirror.send(session, "go");
  gates[0].resolve();
  await until(() => lastRun(chat).some((part) => part.type === "text" && part.text.startsWith("main 0")));
  // The conversation alone: every run's record, none of their steps.
  expect(said()).toBe(0);
  expect(lastRun(chat).filter((part) => part.type === "data-subagent")).toHaveLength(10);
  expect(stepsOf(chat.messages, "r1")).toBe(0);

  // A panel of r1 opens: the chat is resumed once with it, and r1's first round comes with the replay.
  const panel = mirror.retainRun(session, "r1");
  expect(mirror.leases()).toEqual({ chats: 2, runs: 1, outputs: 0 });
  await until(() => stepsOf(chat.messages, "r1") === 1);
  expect(await quiet(() => said("r1"))).toBeGreaterThan(0);
  gates[1].resolve();
  await until(() => stepsOf(chat.messages, "r1") === 2);
  // Only r1 streams: no other run's words, and r1's own all arrive.
  expect(said()).toBe(said("r1"));
  expect(stepsOf(chat.messages, "r2")).toBe(0);

  // Two views of one run are one stream; the run stops with the last of them.
  const again = mirror.retainRun(session, "r1");
  expect(mirror.leases().runs).toBe(2);
  panel();
  expect(mirror.leases().runs).toBe(1);
  gates[2].resolve();
  await until(() => stepsOf(chat.messages, "r1") === 3);
  again();
  expect(mirror.leases()).toEqual({ chats: 1, runs: 0, outputs: 0 });
  const left = said();
  gates[3].resolve();
  await until(() => lastRun(chat).some((part) => part.type === "text" && part.text.startsWith("main 3")));
  // Left behind: nothing of any run came after the lease went, and the reply holds what it had.
  expect(said()).toBe(left);
  expect(stepsOf(chat.messages, "r1")).toBe(3);

  conversation();
  gates[4].resolve();
  gates[5].resolve();
  close();
});

test("an approval of a run nobody follows still reaches the device, and is answered from it", async () => {
  const { gates, mirror, session, chat, said, close } = await stage(10, 1);
  const conversation = mirror.retainChat(session);
  await mirror.send(session, "go");
  gates[0].resolve();
  gates[1].resolve();
  await until(() => pendingOf(chat).length === 1);
  const [item] = pendingOf(chat);
  // r3 raised it and no view follows r3: the item comes with the call it asks for, and no step of the run's besides.
  expect(item).toMatchObject({ kind: "approval", id: "ask" });
  expect(item.from).toBeDefined();
  expect(said()).toBe(0);
  expect(stepsOf(chat.messages, "r3")).toBe(0);
  await mirror.approve(session, "ask", true);
  gates[2].resolve();
  conversation();
  close();
});

test("a view kept mounted behind another holds no lease: a hidden subagent panel gets zero chunks", async () => {
  const { gates, mirror, session, chat, said, close } = await stage(10, 3);
  const shown = signal(false);
  const run = signal<string>("r2");
  const open = signal(false);
  useChatLease(() => mirror, () => session);
  useRunLease(() => mirror, () => session, run, shown);
  useOutputLease(() => mirror, () => session, () => "tool", open);
  await mirror.send(session, "go");
  gates[0].resolve();
  await until(() => lastRun(chat).some((part) => part.type === "text" && part.text.startsWith("main 0")));
  // Mounted but hidden: the chat is held, the run is not.
  expect(mirror.leases()).toEqual({ chats: 1, runs: 0, outputs: 0 });
  gates[1].resolve();
  await until(() => lastRun(chat).some((part) => part.type === "text" && part.text.startsWith("main 1")));
  expect(said()).toBe(0);
  // Shown, it takes the lease and catches up in one update: both rounds at once.
  shown.set(true);
  expect(mirror.leases().runs).toBe(1);
  await until(() => stepsOf(chat.messages, "r2") === 2);
  const words = await quiet(() => said("r2"));
  expect(words).toBeGreaterThan(0);
  shown.set(false);
  expect(mirror.leases().runs).toBe(0);
  gates[2].resolve();
  await until(() => lastRun(chat).some((part) => part.type === "text" && part.text.startsWith("main 2")));
  expect(said("r2")).toBe(words);
  // An output lease is a view's too: a row expanded takes it, collapsed gives it back.
  open.set(true);
  expect(mirror.leases().outputs).toBe(1);
  open.set(false);
  expect(mirror.leases().outputs).toBe(0);
  gates[3].resolve();
  close();
});

test("words of one part said within a window go as one chunk", async () => {
  const batched = await stage(1, 1, { words: 8, pace: 3 });
  const whole = await stage(1, 1, { batch: 0, words: 8, pace: 3 });
  for (const each of [batched, whole]) {
    each.mirror.retainChat(each.session);
    const panel = each.mirror.retainRun(each.session, "r0");
    void panel;
    await each.mirror.send(each.session, "go");
    each.gates[0].resolve();
    await until(() => stepsOf(each.chat.messages, "r0") === 1);
    await quiet(() => each.said());
  }
  const text = (chunks: AgentChunk[]) => chunks.flatMap((chunk) => (chunk.type === "text-delta" && chunk.delta.startsWith("r0") ? [chunk.delta] : [])).join("");
  // The same words, in fewer chunks: the 25 ms window holds the 3 ms apart.
  expect(text(batched.chunks)).toBe(text(whole.chunks));
  expect(batched.said()).toBeLessThan(whole.said());
  batched.gates[1].resolve();
  whole.gates[1].resolve();
  batched.close();
  whole.close();
});

/** What a device that shows one conversation is sent while `runs` subagents stream `rounds` rounds, in a second or so. */
async function measure(follows: boolean, batch: number | undefined) {
  const runs = 10;
  const rounds = 24;
  const { gates, mirror, session, chat, chunks, sent, close } = await stage(runs, rounds, { batch });
  const release = [mirror.retainChat(session)];
  if (follows) for (let run = 0; run < runs; run++) release.push(mirror.retainRun(session, `r${run}`));
  await mirror.send(session, "go");
  await until(() => chat.status === "streaming" || chat.status === "submitted");
  // Settle the resume the leases ask for, then count from the first round.
  await sleep(100);
  const before = { frames: sent.frames, bytes: sent.bytes, chunks: chunks.length };
  const began = Date.now();
  for (let round = 0; round < rounds; round++) {
    gates[round].resolve();
    await sleep(25);
  }
  await until(() => lastRun(chat).some((part) => part.type === "text" && part.text.startsWith(`main ${rounds - 1}`)));
  await sleep(60);
  const seconds = (Date.now() - began) / 1000;
  const result = {
    seconds: Number(seconds.toFixed(2)),
    chunks: chunks.length - before.chunks,
    frames: sent.frames - before.frames,
    bytes: sent.bytes - before.bytes,
    chunksPerSecond: Math.round((chunks.length - before.chunks) / seconds),
    bytesPerSecond: Math.round((sent.bytes - before.bytes) / seconds),
  };
  gates[rounds].resolve();
  release.forEach((stop) => stop());
  close();
  return result;
}

test("a device that shows one conversation is sent a fraction of what ten streaming subagents say", async () => {
  // Before: every run's chunks followed with the session's and sent as they came. After: the conversation alone, in windows.
  const before = await measure(true, 0);
  const after = await measure(false, undefined);
  console.log(`VIEWS before ${JSON.stringify(before)}`);
  console.log(`VIEWS after ${JSON.stringify(after)}`);
  expect(after.bytes).toBeLessThan(before.bytes / 10);
  expect(after.chunks).toBeLessThan(before.chunks / 10);
});

test("the host narrows a followed chat's views and adds none: a run the stream did not begin with stays out", async () => {
  const script = busy(3, 2);
  const host = createHost("desk", "desk", script.harnesses);
  const [here, there] = loopback();
  const wire = counted(here);
  serve(host, wire.server, admit, { batch: 0 });
  const heard: Event[] = [];
  const { remote } = caller<Remote, Event>(there, remoteNames, (event) => void heard.push(event), () => "Lost it");
  await remote.hello("token", null, protocolVersion);
  await remote.addWorkspace("/work");
  const session = await remote.createSession("/work");
  await remote.resume(session, "zero", noViews);
  await remote.send(session, "go");
  // A turn began: resume it, as a mirror does, with the views it holds.
  await until(() => heard.some((event) => event.event === "turn"));
  await remote.resume(session, "one", { runs: ["r0", "r1"], outputs: [] });
  script.gates[0].resolve();
  await until(() => wire.said("r0") > 0 && wire.said("r1") > 0);
  expect(wire.said("r2")).toBe(0);
  // r0 goes: its steps stop at once. r2 is asked for: the stream began without it, so none of it comes.
  await remote.views(session, { runs: ["r1", "r2"], outputs: [] });
  const [r0, r1] = [wire.said("r0"), wire.said("r1")];
  script.gates[1].resolve();
  await until(() => wire.said("r1") > r1);
  expect(wire.said("r0")).toBe(r0);
  expect(wire.said("r2")).toBe(0);
  script.gates[2].resolve();
  script.gates[3].resolve();
  await remote.unfollowChat(session);
  there.close();
});

test("out of sight a mirror's run leases follow nothing, and shown again each catches up in one resume", async () => {
  const { gates, mirror, session, chat, said, close } = await stage(4, 6);
  const conversation = mirror.retainChat(session);
  await mirror.send(session, "go");
  const panel = mirror.retainRun(session, "r1");
  gates[0].resolve();
  await until(() => stepsOf(chat.messages, "r1") === 1);
  await quiet(() => said("r1"));

  // Away: the leases stay with their views, the host stops sending the run's steps, and the main agent's own words keep coming.
  mirror.rest(true);
  expect(mirror.leases()).toEqual({ chats: 2, runs: 1, outputs: 0 });
  const heard = said();
  gates[1].resolve();
  gates[2].resolve();
  await until(() => lastRun(chat).some((part) => part.type === "text" && part.text.startsWith("main 2")));
  await quiet(() => chat.messages.length);
  expect(said()).toBe(heard);
  expect(stepsOf(chat.messages, "r1")).toBe(1);

  // Shown again: one resume brings the run's rounds, with the views the leases hold.
  mirror.rest(false);
  await until(() => stepsOf(chat.messages, "r1") === 3);
  expect(stepsOf(chat.messages, "r2")).toBe(0);
  gates[3].resolve();
  await until(() => stepsOf(chat.messages, "r1") === 4);
  panel();
  conversation();
  close();
});
