// One run, every surface: the row's card, the subagent and delegated panels, the launcher's list and the wake divider all
// read the same node of the session's one tree, found by the run's id whichever reply holds it and whichever replies a
// view holds, so they never disagree on its name, status, time or result. A run the session does not hold is the wake
// marker's snapshot, and says so.
import { expect, test } from "nsh/test";
import { signal } from "nsh";
import type { Host } from "../host";
import { subagentSchema } from "../harness/subagent";
import { type EndedRun, subagentRuns } from "../host/chunks";
import { type AgentMessage, type AgentPart, runIndex, type Subagent, subagentRun, type Wake } from "../host/messages";
import { wakeFor, wakeWith } from "../host/wake";
import { previewHost } from "../preview";
import { active, type AgentNode, agentTree, flatten, nodeOf, tookMs, uniqueMarks, wakeRun, wakeRunMs } from "./agents";
import { agentOf, agentsOf, said, sessionAgents, sessionRuns, tookOf } from "./runs";
import { machineOf, useRemoteHosts } from "./remotes";
import { wakeSpoken, wakeTitle } from "./wake";

const remote = { hostId: "studio-id", machineName: "studio", os: "linux", sessionId: "s" };
const call = (id: string, input: Record<string, unknown> = {}, state: "input-available" | "output-available" = "output-available"): AgentPart =>
  state === "input-available"
    ? { type: "dynamic-tool", toolName: "Task", toolCallId: id, state, input }
    : { type: "dynamic-tool", toolName: "Task", toolCallId: id, state, input, output: {} };
const record = (id: string, info: Partial<Subagent> = {}): AgentPart => ({ type: "data-subagent", id, data: { status: "done", startedAt: 1_000, endedAt: 96_000, ...info } });
const reply = (id: string, parts: AgentPart[]): AgentMessage => ({ id, role: "assistant", parts });
const marker = (id: string, runs: Wake["runs"]): AgentMessage => reply(id, [{ type: "data-wake", data: { cause: "subagent", runs, at: 200_000 } }, { type: "text", text: "Continuing." }]);

/** A session holding `messages`; the scope's turn, when given, is the window a view draws. */
function session(messages: () => AgentMessage[], turn?: () => AgentMessage[]) {
  const host: Host = { ...previewHost(), chat: () => ({ messages: messages(), status: "ready", error: undefined }) };
  return { host, session: "s", rowMessages: turn };
}

/** What each surface says of the run `id`: the row's card, the subagent panel, the delegated panel, the launcher, the wake divider. */
function surfaces(scope: ReturnType<typeof session>, mark: Wake["runs"][number]) {
  const id = mark.toolCallId;
  const row = agentsOf(scope, () => [id])()[0];
  const panel = agentOf(() => scope, () => id).node();
  const launcher = sessionAgents(scope).find((node) => node.id === id);
  const divider = wakeRun(mark, nodeOf(agentsOf(scope, () => [id])(), id));
  return { row, panel, launcher, divider };
}
/** What a surface shows of a node; two surfaces that read one run show the same, from the very same record. */
const facts = (node?: AgentNode) =>
  node && { title: node.title, status: node.status, took: tookOf(node, 500_000), detail: node.detail, parentId: node.parentId, depth: node.depth, record: node.run };
const alike = (a?: AgentNode, b?: AgentNode) => {
  expect(facts(a)).toEqual(facts(b));
  expect(a?.run).toBe(b?.run);
};

test("a run is one node on every surface, for each way it can end", () => {
  const cases: [string, Partial<Subagent>, string][] = [
    ["done", { result: "All good." }, "done"],
    ["failed", { status: "failed", error: "Timed out." }, "failed"],
    ["stopped", { status: "stopped" }, "stopped"],
    // A background run whose channel went: nothing drives it, and its record still says it runs.
    ["lost", { status: "running", background: true, endedAt: undefined }, "unreachable"],
    ["delegated and unreachable", { origin: "delegated", remote, status: "running", link: "offline", endedAt: undefined, result: "Last said." }, "unreachable"],
    ["delegated and done", { origin: "delegated", remote, status: "done", result: "Built." }, "done"],
  ];
  for (const [name, info, status] of cases) {
    const messages = [reply("a", [call("r", { description: "Audit the API", prompt: "Audit.\nMore." }), record("r", { prompt: "Audit.\nMore.", ...info })]), marker("w", [{ toolCallId: "r", name: "Audit.", status: "done", durationMs: 95_000 }])];
    const found = surfaces(session(() => messages), { toolCallId: "r", name: "Audit.", status: "done", durationMs: 95_000 });
    expect(found.row?.status).toBe(status);
    // The same node for the row, the panels and the launcher; the divider reads it and never the marker's older words.
    alike(found.panel, found.row);
    alike(found.launcher, found.row);
    alike(found.divider.node, found.row);
    expect(found.divider.snapshot).toBe(false);
    expect({ title: found.divider.title, status: found.divider.status }).toEqual({ title: found.row?.title, status: found.row?.status });
    // The name is the run's own: its call's description, not the marker's first line of its task.
    expect(found.row?.title).toBe("Audit the API");
    expect(wakeRunMs(found.divider, 500_000)).toBe(found.row && tookMs(found.row, 500_000));
  }
});

test("a run that changed after the wake said it ended reads as it is now, in the title and the line alike", () => {
  const mark: Wake["runs"][number] = { toolCallId: "r", name: "Audit", status: "done", durationMs: 95_000 };
  const body = (info: Partial<Subagent>) => [reply("a", [call("r", { description: "Audit" }), record("r", { description: "Audit", ...info })]), marker("w", [mark])];
  const read = (info: Partial<Subagent>) => {
    const { divider } = surfaces(session(() => body(info)), mark);
    const wake = { cause: "subagent" as const, runs: [{ name: divider.title, status: divider.status }] };
    return { status: divider.status, title: wakeTitle(wake), spoken: wakeSpoken(wake) };
  };
  // A late failure after the wake said done.
  expect(read({ status: "failed", error: "Crashed late." })).toMatchObject({ status: "failed", title: "Audit failed", spoken: "Audit failing" });
  // A cascade stop after the wake.
  expect(read({ status: "stopped" })).toMatchObject({ status: "stopped", title: "Audit stopped" });
  // A run that went on after it ended (a resumed turn, a reused agent id): it runs, and no line calls it finished.
  expect(read({ status: "running", background: true, endedAt: undefined })).toMatchObject({ status: "unreachable", title: "Audit lost connection" });
  // Several runs of mixed endings, one of which changed: still one count of what each is now.
  expect(wakeTitle({ cause: "subagent", runs: [{ name: "a", status: "done" }, { name: "b", status: "unreachable" }] })).toBe("a and b ended");
  expect(wakeTitle({ cause: "subagent", runs: [{ name: "a", status: "unreachable" }, { name: "b", status: "unreachable" }] })).toBe("a and b lost connection");
});

test("a patch to an earlier reply is seen by every surface, whichever replies a view holds", () => {
  const first = signal(reply("a", [call("r", { description: "Audit" }), record("r", { description: "Audit" })]));
  const wakeReply = marker("w", [{ toolCallId: "r", name: "Audit", status: "done" }]);
  // The view draws only the autonomous reply; the run's reply is an earlier one of the session.
  const scope = session(() => [first(), wakeReply], () => [wakeReply]);
  const mark = { toolCallId: "r", name: "Audit", status: "done" as const };
  expect(surfaces(scope, mark).divider.status).toBe("done");
  first.set(reply("a", [call("r", { description: "Audit" }), record("r", { description: "Audit", status: "failed", error: "Crashed." })]));
  const after = surfaces(scope, mark);
  expect(after.row?.status).toBe("failed");
  alike(after.panel, after.row);
  alike(after.launcher, after.row);
  expect(after.divider.status).toBe("failed");
});

test("a run's place in the tree is the same on every surface when its parent is in another reply", () => {
  const messages = [
    reply("a", [call("plan", { description: "Plan" }), record("plan", { description: "Plan", status: "running", endedAt: undefined })]),
    reply("b", [call("port", { description: "Port" }), record("port", { description: "Port", parentRunId: "plan" })]),
  ];
  const scope = session(() => messages, () => [messages[1]]);
  const found = surfaces(scope, { toolCallId: "port", name: "Port", status: "done" });
  expect(found.launcher?.parentId).toBe("plan");
  expect(found.row?.parentId).toBe("plan");
  expect(found.panel?.parentId).toBe("plan");
  expect(found.row?.depth).toBe(1);
  alike(found.row, found.launcher);
  // The panel's "Open parent" finds the agent that started it.
  const { forest } = agentOf(() => scope, () => "port");
  expect(forest().map((node) => node.id)).toEqual(["plan"]);
});

test("two replies holding one tool call id are one run: the newest record, whatever call a later reply repeats", () => {
  const first = reply("a", [call("r", { description: "Audit" }), record("r", { description: "Audit the API", result: "Found two." })]);
  const retried = reply("b", [call("r", { description: "Audit" }, "input-available")]);
  const messages = [first, retried, marker("w", [{ toolCallId: "r", name: "Audit the API", status: "done" }])];
  expect(subagentRun(messages, "r")?.message).toBe(first);
  const found = surfaces(session(() => messages), { toolCallId: "r", name: "Audit the API", status: "done" });
  expect(found.row).toMatchObject({ title: "Audit the API", status: "done", detail: "Found two." });
  alike(found.panel, found.row);
  alike(found.launcher, found.row);
  expect(sessionAgents(session(() => messages)).filter((node) => node.id === "r").length).toBe(1);
  // A newer record is the run's.
  const resumed = reply("c", [record("r", { description: "Audit the API", status: "failed", error: "Again." })]);
  expect(subagentRun([...messages, resumed], "r")?.message).toBe(resumed);
});

test("a coalesced marker names each run once, and a run told twice is one", () => {
  const ended = (id: string, status: EndedRun["status"] = "done"): EndedRun => ({ toolCallId: id, name: `Run ${id}`, status, durationMs: 5_000 });
  const wake = wakeFor([ended("a"), ended("b"), ended("a", "failed")], 1);
  expect(wake.runs.map((mark) => mark.toolCallId)).toEqual(["a", "b"]);
  expect(wake.runs[0]).toEqual({ toolCallId: "a", name: "Run a", status: "done", durationMs: 5_000 });
  expect(wakeWith(wake, ended("b"))).toBe(wake);
  expect(wakeWith(wake, ended("c")).runs.map((mark) => mark.toolCallId)).toEqual(["a", "b", "c"]);
  // A marker stored with a run twice shows it once.
  expect(uniqueMarks([...wake.runs, { toolCallId: "a", name: "Run a", status: "done" }]).map((mark) => mark.toolCallId)).toEqual(["a", "b"]);
});

test("a run the session does not hold is the marker's snapshot, consistently", () => {
  const mark: Wake["runs"][number] = { toolCallId: "gone", name: "Audit the API", status: "failed", durationMs: 95_000 };
  const scope = session(() => [reply("a", [{ type: "text", text: "Hello." }]), marker("w", [mark])]);
  const found = surfaces(scope, mark);
  expect(found.row).toBeUndefined();
  expect(found.panel).toBeUndefined();
  expect(found.launcher).toBeUndefined();
  expect(found.divider).toMatchObject({ snapshot: true, title: "Audit the API", status: "failed" });
  expect(said(wakeRunMs(found.divider, 500_000))).toBe("1m 35s");
});

test("the host names and times a run as every surface does", () => {
  const written: AgentMessage["parts"] = [];
  const ended: EndedRun[] = [];
  const ledger = subagentRuns(() => {}, () => {}, (run) => ended.push(run));
  const turn = ledger.turn((chunks) => chunks.forEach((chunk) => chunk.type === "data-subagent" && chunk.id && written.push({ type: "data-subagent", id: chunk.id, data: chunk.data })));
  turn.change({ type: "koi-subagent", toolCallId: "r", status: "running", background: true, prompt: "Audit.\nMore.", startedAt: 1_000 });
  turn.change({ type: "koi-subagent", toolCallId: "r", status: "done", endedAt: 96_000, result: "ok" });
  const info = written.findLast((part) => part.type === "data-subagent")?.data;
  const node = nodeOf(agentTree(runIndex([reply("a", written)]), { live: () => false, harness: () => undefined }), "r");
  expect(ended).toHaveLength(1);
  expect(ended[0].name).toBe(node?.title);
  expect(ended[0].durationMs).toBe(node && tookMs(node, 999_999));
  expect(ended[0].durationMs).toBe(95_000);
  expect(info && ledger.name("r")).toBe(node?.title);
});

test("a delegated run on a machine that went offline is unreachable on every surface, and its time stops", () => {
  const link = signal<"connected" | "offline">("connected");
  const studio: Host = { ...previewHost({ name: "studio" }), id: "studio-id", connection: link };
  useRemoteHosts((id) => (id === studio.id ? studio : undefined));
  const info: Partial<Subagent> = { origin: "delegated", remote, status: "running", endedAt: undefined, description: "Build" };
  const messages = [reply("a", [call("r"), record("r", info)])];
  const mark: Wake["runs"][number] = { toolCallId: "r", name: "Build", status: "done" };
  const scope = session(() => messages);
  expect(surfaces(scope, mark).row?.status).toBe("running");
  link.set("offline");
  const found = surfaces(scope, mark);
  expect(found.row?.status).toBe("unreachable");
  alike(found.panel, found.row);
  expect(found.divider.status).toBe("unreachable");
  expect(found.row && active(found.row.status)).toBe(false);
  useRemoteHosts(() => undefined);
});

test("the session's runs are indexed once for every reader, and a reply that did not change keeps its runs", () => {
  const a = reply("a", [call("x", { description: "X" }), record("x", { description: "X" })]);
  const b = reply("b", [{ type: "text", text: "hi" }]);
  const first = runIndex([a, b]);
  expect(runIndex([a, b])).not.toBe(first);
  const list = [a, b];
  expect(runIndex(list)).toBe(runIndex(list));
  const next = runIndex([a, b, reply("c", [call("y"), record("y", { parentRunId: "x" })])]);
  expect(next.get("x")).toBe(first.get("x"));
  expect(next.kids("x")).toEqual(["y"]);
  expect(next.top).toEqual(["x"]);
  expect(next.root("y")).toBe("x");
  // The scope's session is read the same by whoever asks.
  const scope = session(() => list);
  expect(sessionRuns(scope)).toBe(sessionRuns(scope));
  expect(flatten(agentTree(sessionRuns(scope), { live: () => false, harness: () => undefined })).map((node) => node.id)).toEqual(["x"]);
});

test("where a delegated run's machine is: this host, a mirrored host from a phone, a paired machine online or offline, one not listed", () => {
  const link = signal<"connected" | "offline">("connected");
  const paired: Host = { ...previewHost({ name: "studio" }), id: "studio-id", connection: link };
  // A phone mirrors the desktop: its own list holds the desktop under that machine's own id, not `this`.
  const mirror: Host = { ...previewHost({ name: "raj on linux" }), id: "desktop-install-id", connection: signal<"connected" | "offline">("connected") };
  useRemoteHosts((id) => (id === paired.id ? paired : undefined));
  expect(machineOf(mirror, "this")).toEqual({ host: mirror, reach: "connected" });
  expect(machineOf(mirror, mirror.id)).toEqual({ host: mirror, reach: "connected" });
  expect(machineOf(mirror, "studio-id")).toEqual({ host: paired, reach: "connected" });
  link.set("offline");
  expect(machineOf(mirror, "studio-id").reach).toBe("offline");
  // Not in this device's list: unknown, which is not unreachable.
  expect(machineOf(mirror, "someone-else")).toEqual({ host: undefined, reach: "unlisted" });
  // The host the session is on, itself given up on.
  const gone: Host = { ...mirror, connection: signal<"connected" | "offline">("offline") };
  expect(machineOf(gone, "this").reach).toBe("offline");
  useRemoteHosts(() => undefined);
});

test("a run on a machine this device does not list reads as its record says, never unreachable on the viewer's list alone; an older host's record degrades the same", () => {
  useRemoteHosts(() => undefined);
  const mark: Wake["runs"][number] = { toolCallId: "r", name: "Build", status: "done" };
  const status = (info: object) => {
    const messages = [reply("a", [call("r"), record("r", { description: "Build", ...info })])];
    return surfaces(session(() => messages), mark);
  };
  // Not listed (a phone that never paired the machine, a mirrored host's `this`): running, as its host reports.
  expect(status({ origin: "delegated", remote, status: "running", endedAt: undefined }).row?.status).toBe("running");
  expect(status({ origin: "delegated", remote: { ...remote, hostId: "this" }, status: "running", endedAt: undefined }).row?.status).toBe("running");
  // The host itself says it lost the machine: unreachable, on every surface.
  const lost = status({ origin: "delegated", remote, status: "running", endedAt: undefined, link: "offline" });
  expect(lost.row?.status).toBe("unreachable");
  alike(lost.panel, lost.row);
  // An older host: no link, no os, no child session yet, and a link word this build does not know. The record still reads.
  const old = { type: "data-subagent" as const, id: "r", data: subagentSchema.parse({ status: "running", startedAt: 1_000, origin: "delegated", remote: { hostId: "this", machineName: "raj on linux" }, link: "paused" }) };
  expect(old.data.link).toBeUndefined();
  const older = [reply("a", [call("r"), old])];
  const found = surfaces(session(() => older), mark);
  expect(found.row?.status).toBe("queued");
  alike(found.panel, found.row);
});
