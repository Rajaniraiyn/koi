// The wire's byte budget: what a list change and a hello cost must not grow with the number of sessions.
import { generateId } from "ai";
import { SessionStore } from "koi-store";
import { signal } from "nsh";
import { expect, test } from "nsh/test";
import { agent, bash, reply, user, words } from "../conversation/synthetic";
import { createHost, type HostEvent, type SessionInfo } from "../host";
import { type AgentMessage, subagentRun } from "../host/messages";
import { sessionStore } from "../host/session-store";
import { completeRun, elidedOf, previewedRuns, stepsOf } from "../host/steps";
import { connect } from "./connect";
import { loopback } from "./loopback";
import { type Event, protocolVersion, type Remote, remoteNames } from "./protocol";
import { answer, caller } from "./rpc";
import { serve } from "./serve";
import { countingLoopback, syntheticSessions, until } from "./testing";

/** A host listing `count` sessions, and a way to change them as the real one does (a new list, then its `lists` event). */
async function listing(count: number) {
  const host = createHost("desk", "desk");
  const sessions = signal<SessionInfo[]>(syntheticSessions(count));
  let tell: (event: HostEvent) => void = () => {};
  const wire = countingLoopback();
  serve({ ...host, sessions, observe: (listener) => (tell = listener, host.observe(listener)) }, wire.server, () => "token");
  const change = (edit: (all: SessionInfo[]) => SessionInfo[]) => (sessions.update(edit), tell({ type: "lists" }));
  return { ...wire, sessions, change };
}

const measure = async (count: number) => {
  const { client, frames, change } = await listing(count);
  const remote = await connect(client, "token");
  const hello = frames.find((frame) => frame.name === "reply")?.bytes ?? 0;
  await until(() => remote.sessions().length === count);
  const settled = frames.length;
  // The kinds of change a list sees: one session's title and its status, a new session, a removed one, a queued prompt.
  const sent = async (edit: Parameters<typeof change>[0], names: string[]) => {
    const from = frames.length;
    change(edit);
    await until(() => frames.length > from);
    const events = frames.slice(from);
    expect(events.map((frame) => frame.name)).toEqual(names);
    return events.reduce((total, frame) => total + frame.bytes, 0);
  };
  const title = await sent((all) => all.map((session, at) => (at === 3 ? { ...session, title: "Renamed" } : session)), ["upsert"]);
  const status = await sent((all) => all.map((session, at) => (at === 4 ? { ...session, status: "streaming" as const } : session)), ["upsert"]);
  const added = await sent((all) => [{ ...syntheticSessions(1)[0], id: "new", title: "New session" }, ...all], ["upsert"]);
  const removed = await sent((all) => all.filter((session) => session.id !== "new"), ["remove"]);
  const queued = await sent((all) => all.map((session, at) => (at === 5 ? { ...session, queue: [{ id: "q", text: "x".repeat(2000), images: 0 }] } : session)), ["upsert"]);
  remote.close();
  return { hello, title, status, added, removed, queued, settled, mirrored: remote.sessions().length };
};

test("a list change costs the same bytes at 20 sessions as at 2,000, and a hello is bounded", async () => {
  const small = await measure(20);
  const large = await measure(2000);
  console.log(`WIRE sessions=20 ${JSON.stringify(small)}`);
  console.log(`WIRE sessions=2000 ${JSON.stringify(large)}`);
  for (const kind of ["title", "status", "added", "removed", "queued"] as const) {
    expect(large[kind]).toBeLessThan(1024);
    // The ids differ by a digit or two: the cost is the same to within that.
    expect(Math.abs(large[kind] - small[kind])).toBeLessThan(16);
  }
  // A queued prompt rides the follow of its chat, not the summary of its session.
  expect(large.queued).toBeLessThan(large.title + 64);
  // The first page: a page of summaries and a cursor, however many sessions there are.
  expect(large.hello).toBeLessThan(20 * 1024);
  expect(large.hello).toBeLessThan(small.hello * 8);
});

test("pages bring the rest of the sessions", async () => {
  const { client, frames, change } = await listing(300);
  const remote = await connect(client, "token");
  await until(() => remote.sessions().length === 300);
  // The pages after the first are replies of their own, none bigger than a page.
  const replies = frames.filter((frame) => frame.name === "reply");
  expect(replies.length).toBe(5);
  expect(Math.max(...replies.map((frame) => frame.bytes))).toBeLessThan(20 * 1024);
  change((all) => all.slice(1));
  await until(() => remote.sessions().length === 299);
  remote.close();
});

test("a keyed event lost on the way makes the mirror read the summaries again", async () => {
  const host = createHost("desk", "desk");
  const sessions = signal<SessionInfo[]>(syntheticSessions(10));
  let tell: (event: HostEvent) => void = () => {};
  const [here, there] = loopback();
  let drop = false;
  serve({ ...host, sessions, observe: (listener) => (tell = listener, host.observe(listener)) }, {
    ...here,
    send: (text) => (drop && JSON.parse(text).event === "upsert" ? void (drop = false) : here.send(text)),
  }, () => "token");
  const remote = await connect(there, "token");
  await until(() => remote.sessions().length === 10);
  const edit = (title: string, id: string) => (sessions.update((all) => all.map((session) => (session.id === id ? { ...session, title } : session))), tell({ type: "lists" }));
  drop = true;
  edit("Lost", "session-1");
  edit("Seen", "session-2");
  await until(() => remote.sessions().find((session) => session.id === "session-2")?.title === "Seen");
  // The gap reads everything again, so the lost change arrives too.
  await until(() => remote.sessions().find((session) => session.id === "session-1")?.title === "Lost");
  sessions.update((all) => all.filter((session) => session.id !== "session-9"));
  tell({ type: "lists" });
  await until(() => remote.sessions().length === 9);
  remote.close();
});

test("a device and a host of different protocols refuse each other with a clear error", async () => {
  const [here, there] = loopback();
  serve(createHost("desk", "desk"), here, () => "token");
  const { remote } = caller<Remote, Event>(there, remoteNames, () => {}, () => "Lost it");
  await expect(remote.hello("secret", null, protocolVersion - 1)).rejects.toThrow("This Koi speaks protocol");
  const [old, far] = loopback();
  answer(old, { async hello() { return { id: "old", name: "old", home: "/", token: "t", workspaces: [], sessions: [], seq: 0 }; } }, { hello: true });
  await expect(connect(far, "token")).rejects.toThrow("the host speaks an older one");
  const [newer, farther] = loopback();
  answer(newer, { async hello() { return { id: "new", name: "new", home: "/", token: "t", protocol: protocolVersion + 1, workspaces: [], sessions: [], seq: 0 }; } }, { hello: true });
  await expect(connect(farther, "token")).rejects.toThrow(`the host speaks ${protocolVersion + 1}`);
});

/** A reply of `runs` subagents, each of `steps` tool steps of `bytes` of output, which a collapsed row shows as a line. */
const crowded = (turn: number, runs: number, steps: number, bytes: number): AgentMessage[] => [
  user(`u${turn}`, `Look into it, round ${turn}.`),
  reply(`a${turn}`, ...Array.from({ length: runs }, (_, run) => [
    ...agent(`t${turn}r${run}`, `Agent ${run} of ${turn}`),
    ...Array.from({ length: steps }, (_, step) => bash(`t${turn}r${run}s${step}`, step, bytes, `t${turn}r${run}`)),
  ]).flat(), words(turn)),
];

test("a history page carries each run's last step; the whole run is read when a view of it opens", async () => {
  const [runs, steps, bytes, turns] = [6, 40, 1500, 8];
  const scope = `steps-${generateId()}`;
  const store = sessionStore(scope, SessionStore.inMemory());
  const info = { id: "long", agent: "claude-code" as const, workspace: "/work", updated: 1, title: "Long", permissionMode: "default", status: "ready" as const, waiting: false, hasMessages: true, queue: [] };
  const transcript = Array.from({ length: turns }, (_, turn) => crowded(turn, runs, steps, bytes)).flat();
  await store.save(info, undefined, undefined, undefined, []);
  await store.save(info, undefined, undefined, undefined, transcript);
  const host = createHost(scope, "desk", undefined, undefined, store);
  await host.ready;
  const wire = countingLoopback();
  serve(host, wire.server, () => "token");
  const remote = await connect(wire.client, "token");
  await until(() => remote.sessions().length === 1);

  // The page before the tail, whole and as a preview, over the same wire.
  const bytesOf = async (previews: boolean) => {
    const from = wire.frames.length;
    const page = await remote.history?.("long", turns * 2 - 2, { previews });
    return { page, bytes: wire.frames.slice(from).reduce((total, frame) => total + frame.bytes, 0) };
  };
  const whole = await bytesOf(false);
  const preview = await bytesOf(true);
  console.log(`STEPS ${turns - 1} turns of ${runs} runs x ${steps} steps: whole page ${whole.bytes} B, preview ${preview.bytes} B (${Math.round((preview.bytes / whole.bytes) * 100)}%)`);
  expect(preview.bytes).toBeLessThan(whole.bytes / 10);

  // A previewed reply: one step of each run (its line), the mark of how many went, and the record counting them all.
  const message = preview.page?.messages.find((each) => each.id === `a${turns - 2}`);
  expect(message).toBeDefined();
  if (!message) return;
  const run = `t${turns - 2}r2`;
  expect(previewedRuns(message).length).toBe(runs);
  expect(stepsOf(message, run).length).toBe(1);
  const mark = elidedOf(stepsOf(message, run)[0]);
  expect(mark?.steps).toBe(steps - 1);
  expect(subagentRun([message], run)?.info?.usage?.toolUses).toBe(steps);

  // Opening that run reads its steps alone: a run's worth of bytes, not the reply's.
  const from = wire.frames.length;
  const read = await remote.steps?.("long", message.id, mark?.ordinal ?? -1, run);
  const fetched = wire.frames.slice(from).reduce((total, frame) => total + frame.bytes, 0);
  console.log(`STEPS one run of ${steps} steps read: ${fetched} B`);
  expect(read?.length).toBe(steps);
  expect(fetched).toBeLessThan(whole.bytes / (runs * 2));
  // Put in the reply's place, it is the reply as the store holds it, the other runs still previews.
  const original = whole.page?.messages.find((each) => each.id === message.id);
  const completed = completeRun(message, run, read ?? []);
  expect(stepsOf(completed, run)).toEqual(original ? stepsOf(original, run) : []);
  expect(previewedRuns(completed).length).toBe(runs - 1);
  // A place that holds another message answers none.
  expect(await remote.steps?.("long", "someone-else", mark?.ordinal ?? 0, run)).toEqual([]);
  remote.close();
});
