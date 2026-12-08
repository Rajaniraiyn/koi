import { expect, test } from "nsh/test";
import { type AgentMessage, type AgentPart, runIndex, type Subagent, statusOf, subagentRun } from "../host/messages";
import { type AgentContext, agentIds, agentStatus, agentTree, ancestors, flatten, groupSpoken, groupTitle, machineMark, nodeOf, span, statusTable, tally } from "./agents";
import { foldTurn } from "./fold";
import { atoms } from "./segments";

const remote = { hostId: "studio-id", machineName: "studio", os: "linux" };
const record = (id: string, info: Partial<Subagent>): AgentPart => ({ type: "data-subagent", id, data: { status: "running", startedAt: 1, ...info } });
const delegateCall = (id: string, state: "input-available" | "output-available" | "output-error" | "output-denied" = "output-available"): AgentPart =>
  state === "output-error"
    ? { type: "dynamic-tool", toolName: "delegate_task", toolCallId: id, state, input: { task: "echo" }, errorText: "No such machine" }
    : state === "output-denied"
      ? { type: "dynamic-tool", toolName: "delegate_task", toolCallId: id, state, input: { task: "echo" }, approval: { id: `a-${id}`, approved: false } }
      : state === "output-available"
        ? { type: "dynamic-tool", toolName: "delegate_task", toolCallId: id, state, input: { task: "echo" }, output: { taskId: id } }
        : { type: "dynamic-tool", toolName: "delegate_task", toolCallId: id, state, input: { task: "echo" } };
const agentCall = (id: string): AgentPart => ({ type: "dynamic-tool", toolName: "Task", toolCallId: id, state: "input-available", input: { description: "echo" } });
const reply = (parts: AgentPart[]): AgentMessage => ({ id: "r", role: "assistant", parts });
const run = (info: Partial<Subagent>) => {
  const found = subagentRun([reply([delegateCall("d"), record("d", { origin: "delegated", remote, ...info })])], "d");
  if (!found) throw new Error("no run");
  return found;
};

test("a delegated run's status is derived from its record alone", () => {
  const table: [Partial<Subagent>, string][] = [
    [{ remote: { ...remote, sessionId: undefined } }, "queued"],
    [{ remote: { ...remote, sessionId: "s" } }, "running"],
    [{ remote: { ...remote, sessionId: "s" }, blocked: "question" }, "blocked"],
    [{ remote: { ...remote, sessionId: "s" }, blocked: "approval", link: "offline" }, "blocked"],
    [{ remote: { ...remote, sessionId: "s" }, blocked: "approval", link: "reconnecting" }, "blocked"],
    [{ remote: { ...remote, sessionId: "s" }, link: "reconnecting" }, "waiting"],
    [{ remote: { ...remote, sessionId: "s" }, link: "offline" }, "unreachable"],
    [{ link: "offline" }, "unreachable"],
    [{ link: "reconnecting" }, "waiting"],
    [{ status: "done", remote: { ...remote, sessionId: "s" }, link: "offline" }, "done"],
    [{ status: "failed", blocked: "question" }, "failed"],
    [{ status: "stopped" }, "stopped"],
  ];
  for (const [info, status] of table) {
    // Nothing on this machine drives a delegated run, which never makes it lost or stopped.
    expect(agentStatus(run(info), false)).toBe(status);
    expect(agentStatus(run(info), true)).toBe(status);
  }
  expect(statusOf(run({ remote: { ...remote, sessionId: "s" } }), false)).toBe("running");
});

test("native runs take the same labels", () => {
  const native = (info: Partial<Subagent>, live: boolean) => {
    const found = subagentRun([reply([agentCall("n"), record("n", info)])], "n");
    if (!found) throw new Error("no run");
    return agentStatus(found, live);
  };
  expect(native({}, true)).toBe("running");
  expect(native({}, false)).toBe("stopped");
  expect(native({ background: true }, false)).toBe("unreachable");
  expect(native({ status: "done" }, false)).toBe("done");
  expect(native({ status: "failed" }, true)).toBe("failed");
});

test("a group reads its count, its most pressing statuses first, and its span", () => {
  expect(tally(["running", "blocked", "running", "done"])).toBe("1 blocked, 2 running, 1 done");
  expect(tally(["done", "done"])).toBe("2 done");
  expect(groupTitle(["Audit the API"])).toBe("Audit the API");
  expect(groupTitle(["a", "b", "c"])).toBe("3 agents");
  expect(groupSpoken(["a", "b", "c"], ["running", "running", "blocked"])).toBe("3 agents, 1 blocked, 2 running");
  expect(groupSpoken(["Audit"], ["done"])).toBe("Agent Audit, 1 done");
  expect(span([{ startedAt: 1000, endedAt: 4000, active: false }, { startedAt: 2000, active: true }], 9000)).toBe(8000);
  expect(span([{ startedAt: 1000, endedAt: 4000, active: false }, { startedAt: 500, endedAt: 3000, active: false }], 9000)).toBe(3500);
  expect(span([{ active: true }], 9000)).toBe(undefined);
  expect(machineMark("linux").name).toBe("Linux");
  expect(machineMark("macos").icon).toBe(machineMark("windows").icon);
  expect(machineMark("plan9").name).toBe("plan9");
});

test("a reply's native and delegated agents are one group, where the first appears", () => {
  const parts = [
    { type: "text", text: "Splitting the work." },
    agentCall("n1"),
    record("n1", { description: "Read the docs" }),
    delegateCall("d1"),
    record("d1", { origin: "delegated", remote }),
    { type: "text", text: "Both started." },
    delegateCall("d2", "input-available"),
    record("d2", { origin: "delegated", remote }),
  ] satisfies AgentPart[];
  expect(agentIds(parts)).toEqual(["n1", "d1", "d2"]);
  const kinds = atoms(parts).map((atom) => atom.kind);
  expect(kinds).toEqual(["text", "agents", "text"]);
  const group = atoms(parts).find((atom) => atom.kind === "agents");
  expect(group?.kind === "agents" ? group.ids : []).toEqual(["n1", "d1", "d2"]);
  expect(group?.key).toBe("agents:n1");
  // One row per reply in the turn's fold, outside any tool group.
  const fold = foldTurn("t", [reply(parts)], { live: true, showReasoning: true });
  const shown = fold.sections.flatMap((section) => section.blocks.flatMap((block) => (block.kind === "shown" ? [block.item.kind] : [block.kind])));
  expect(shown.filter((kind) => kind === "agents").length).toBe(1);
});

test("the delegating call's row goes once its card exists, and stays when the call failed", () => {
  const rows = (parts: AgentPart[]) => atoms(parts).flatMap((atom) => (atom.kind === "step" && "toolCallId" in atom.step ? [atom.step.toolCallId] : []));
  expect(rows([delegateCall("d1"), record("d1", { origin: "delegated", remote })])).toEqual([]);
  expect(rows([delegateCall("d1", "output-error"), record("d1", { origin: "delegated", remote, status: "failed" })])).toEqual(["d1"]);
  expect(rows([delegateCall("d1", "output-denied"), record("d1", { origin: "delegated", remote, status: "failed" })])).toEqual(["d1"]);
  // No card, no hiding: a call whose id is no run's stays a row.
  expect(rows([delegateCall("d9")])).toEqual(["d9"]);
  // The machine tools stay ordinary rows.
  const others: AgentPart[] = ["machines", "task_status", "task_cancel"].map((toolName, n) => ({ type: "dynamic-tool", toolName, toolCallId: `o${n}`, state: "output-available", input: {}, output: {} }));
  expect(rows([...others, delegateCall("d1"), record("d1", { origin: "delegated", remote })])).toEqual(["o0", "o1", "o2"]);
});

// The tree: runs under the runs that started them.
const call = (id: string, parent?: string): AgentPart => ({
  type: "dynamic-tool", toolName: "Task", toolCallId: id, state: "input-available", input: { description: id },
  ...(parent ? { callProviderMetadata: { koi: { parentToolCallId: parent } } } : {}),
});
/** A run's call and record: `parent` is the run that started it. */
const nested = (id: string, parent?: string, info: Partial<Subagent> = {}): AgentPart[] => [call(id, parent), record(id, { description: id, parentRunId: parent, ...info })];
const idle: AgentContext = { live: () => false, harness: () => undefined };
const driven: AgentContext = { live: () => true, harness: () => "claude-code" };
const ids = (nodes: readonly { id: string }[]) => nodes.map((node) => node.id);

test("agents stand under the agents that started them, in the order they first appear, with their depth and place", () => {
  const parts = [...nested("a"), ...nested("b", "a"), ...nested("c", "b"), ...nested("d", "a"), ...nested("e"), ...nested("f", "c")];
  const roots = agentTree(runIndex([reply(parts)]), driven);
  expect(ids(roots)).toEqual(["a", "e"]);
  expect(ids(flatten(roots))).toEqual(["a", "b", "c", "f", "d", "e"]);
  expect(flatten(roots).map((node) => [node.id, node.depth, node.parentId])).toEqual([["a", 0, undefined], ["b", 1, "a"], ["c", 2, "b"], ["f", 3, "c"], ["d", 1, "a"], ["e", 0, undefined]]);
  expect(nodeOf(roots, "f")?.depth).toBe(3);
  expect(ids(ancestors(roots, nodeOf(roots, "f") ?? roots[0]))).toEqual(["c", "b", "a"]);
  // What is under a node, counted by how it stands.
  expect(nodeOf(roots, "a")?.below).toEqual(["running", "running", "running", "running"]);
  // One level of the reply's parts, for the group row and a panel's own.
  expect(agentIds(parts)).toEqual(["a", "e"]);
  expect(agentIds(parts, "a")).toEqual(["b", "d"]);
  expect(agentIds(parts, "b")).toEqual(["c"]);
});

test("a run whose parent the replies do not hold, or that records none, is the main agent's own; so is a parent loop", () => {
  const parts = [...nested("a", "gone"), ...nested("b", "b"), record("c", { parentRunId: "d" }), record("d", { parentRunId: "c" })];
  const roots = agentTree(runIndex([reply(parts)]), idle);
  expect(ids(roots)).toEqual(["a", "b"]);
  expect(ids(flatten(roots))).toEqual(["a", "b"]);
  // Records of before the tree (none says a parent) are direct children, however their calls were nested.
  const old = [call("x"), call("y", "x"), record("x", {}), record("y", {})];
  expect(ids(agentTree(runIndex([reply(old)]), idle))).toEqual(["x", "y"]);
});

test("the host drives what runs under a run it drives, and what a run that ended started stays as the host left it", () => {
  const parts = [...nested("a"), ...nested("b", "a"), ...nested("c", "b"), ...nested("d", "a", { status: "done", endedAt: 2 }), ...nested("e", "d")];
  // Only the root's reply is the one being written: the runs under it are driven with it.
  const roots = agentTree(runIndex([reply(parts)]), { live: (run) => run.toolCallId === "a", harness: () => undefined });
  expect(flatten(roots).map((node) => [node.id, node.status])).toEqual([["a", "running"], ["b", "running"], ["c", "running"], ["d", "done"], ["e", "stopped"]]);
  // Nothing drives them: each reads as stopped, a background one as unreachable.
  const none = agentTree(runIndex([reply([...nested("a", undefined, { background: true }), ...nested("b", "a")])]), idle);
  expect(flatten(none).map((node) => node.status)).toEqual(["unreachable", "stopped"]);
});

test("a native and a delegated agent are nodes of one tree, the delegated one under the subagent that delegated it", () => {
  const parts = [...nested("a"), call("d", "a"), record("d", { origin: "delegated", remote: { ...remote, sessionId: "s" }, parentRunId: "a", description: "Build", blocked: "approval" })];
  const roots = agentTree(runIndex([reply(parts)]), driven);
  const delegated = nodeOf(roots, "d");
  expect(delegated).toMatchObject({ origin: "delegated", parentId: "a", depth: 1, status: "blocked", blocked: "approval", machine: { name: "studio", os: "linux" }, detail: "Needs your approval" });
  expect(nodeOf(roots, "a")?.origin).toBe("native");
});

test("every status's words, mark and tones are one table; only blocked and failed color a count", () => {
  expect(Object.keys(statusTable).sort()).toEqual(["blocked", "done", "failed", "queued", "running", "stopped", "unreachable", "waiting"]);
  expect(Object.entries(statusTable).filter(([, facts]) => facts.count !== "muted").map(([status]) => status).sort()).toEqual(["blocked", "failed"]);
  // Running is the one status with no icon: it spins.
  expect(Object.entries(statusTable).filter(([, facts]) => !facts.icon).map(([status]) => status)).toEqual(["running"]);
  expect(tally(["done", "stopped", "running", "failed", "blocked"])).toBe("1 blocked, 1 failed, 1 running, 1 stopped, 1 done");
});

test("fifty agents, five levels down, are built once, and a change to one leaves every other node the very same object", () => {
  const parts: AgentPart[] = [];
  for (let n = 0; n < 50; n++) parts.push(...nested(`n${n}`, n === 0 ? undefined : `n${n % 5 === 0 ? 0 : n - 1}`, n % 7 === 0 ? { status: "done", endedAt: 2 } : {}));
  const message = reply(parts);
  const before = agentTree(runIndex([message]), driven);
  expect(flatten(before).length).toBe(50);
  expect(Math.max(...flatten(before).map((node) => node.depth))).toBe(5);
  // The same replies, again: nothing is rebuilt.
  const again = agentTree(runIndex([{ ...message }]), driven, before);
  expect(again[0]).toBe(before[0]);
  // One run's record changes: it and what is above it are new; the rest are the same.
  const changed = reply(parts.map((part) => (part.type === "data-subagent" && part.id === "n23" ? { ...part, data: { ...part.data, summary: "now" } } : part)));
  const after = agentTree(runIndex([changed]), driven, before);
  const same = flatten(after).filter((node) => flatten(before).includes(node));
  expect(same.length).toBe(50 - 1 - ancestors(after, nodeOf(after, "n23") ?? after[0]).length);
  expect(nodeOf(after, "n23")?.detail).toBe("now");
});
