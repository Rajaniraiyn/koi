// The wire's byte budget: what a list change and a hello cost must not grow with the number of sessions.
import { signal } from "nsh";
import { expect, test } from "nsh/test";
import { createHost, type HostEvent, type SessionInfo } from "../host";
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
