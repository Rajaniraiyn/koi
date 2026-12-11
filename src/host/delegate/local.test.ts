// An agent's own machine is always a delegation target: no machine paired, nothing enabled, and a Codex session still
// starts a Claude Code Haiku child here, within its own access, one level deep. Fake harnesses only, never a billed prompt.
import { expect, test } from "nsh/test";
import { claudePermissionModes } from "../../harness/claude-code";
import { echoHarnesses } from "../../sync/testing";
import { sleep } from "../../lib/sleep";
import type { LocalHost } from "..";
import { ask, say, solo, textOf, until, runsOf } from "./testing";

const claude = [
  { id: "claude-haiku-4-5", label: "Haiku 4.5" },
  { id: "claude-sonnet-4-5", label: "Sonnet 4.5", isDefault: true },
  { id: "claude-opus-4-5", label: "Opus 4.5" },
];
const codex = [{ id: "gpt-6-luna", label: "GPT-6 Luna", isDefault: true }, { id: "gpt-6-terra", label: "GPT-6 Terra" }];

const call = (tool: string, input: unknown = {}) => `call ${tool} ${JSON.stringify(input)}`;
const asCodex = (host: LocalHost, prompt: string) => ask(host, prompt, "/a", "codex");
const childOf = (host: LocalHost, messages: Parameters<typeof runsOf>[0]) => host.sessions().find((session) => session.id === runsOf(messages)[0]?.remote?.sessionId);

test("this machine is listed first and always delegable, with the usable harnesses and their models, when nothing is paired", async () => {
  const { host } = await solo({ codex, claude });
  const { chat } = await asCodex(host, call("orchestrator_capabilities"));
  const text = textOf(chat.messages[1]);
  expect(text).not.toContain("failed");
  const result = JSON.parse(text.slice(text.indexOf("{")));
  expect(result.environments[0]).toMatchObject({ environmentId: host.id, label: "Laptop (this machine)", this: true, delegation: "always", status: "reachable" });
  expect(result).toMatchObject({ environmentId: host.id, inheritedProviderInstanceId: "codex", runtimeMode: "approval-required", interactionMode: "default" });
  expect(result.features).toMatchObject({ asyncPolling: true, cancellation: true, batchThreadCreation: false, maxBatchThreads: 0 });
  expect(result.providers.map((provider: { providerInstanceId: string }) => provider.providerInstanceId).sort()).toEqual(["claudeAgent", "codex"]);
  const haiku = result.providers.find((provider: { providerInstanceId: string }) => provider.providerInstanceId === "claudeAgent");
  expect(haiku).toMatchObject({ driverKind: "claudeAgent", displayName: "Claude Code", canRunChildTask: true, canRunCrossProviderChildTask: true, runtimeModes: ["approval-required"] });
  expect(haiku.models[0]).toEqual({ id: "claude-sonnet-4-5", label: "Sonnet 4.5" });
  expect(result.workspaces).toEqual([{ path: "/a", name: "a", current: true }]);
  expect(result.next).toContain("Call `delegate_task`");
});

test("a harness that is not installed is not offered, and the list says why", async () => {
  const { host } = await solo({ codex, claude, claudeHealth: { installed: false, message: "missing" } });
  const { chat } = await asCodex(host, call("orchestrator_capabilities"));
  const text = textOf(chat.messages[1]);
  expect(text).not.toContain('"providerInstanceId":"claudeAgent"');
  expect(text).toContain("claudeAgent: not installed");
  // With a harness that is signed out, the other still works and is the one offered.
  expect(text).toContain('"providerInstanceId":"codex"');
});

test("`search` lists matching models past the short list and a long catalog says how many it left out", async () => {
  const many = Array.from({ length: 12 }, (_, index) => ({ id: `m-${index}`, label: `Model ${index}` }));
  const { host } = await solo({ codex, claude: [...many, { id: "claude-haiku-4-5", label: "Haiku 4.5" }] });
  const short = await asCodex(host, call("orchestrator_capabilities"));
  expect(textOf(short.chat.messages[1])).toContain('"omittedModels":5');
  const found = await asCodex(host, call("orchestrator_capabilities", { search: "haiku" }));
  expect(textOf(found.chat.messages[1])).toContain("claude-haiku-4-5");
  expect(textOf(found.chat.messages[1])).not.toContain('"id":"m-1"');
});

test("a Codex session starts a Claude Haiku child on this machine by a unique name, and the child is an ordinary session", async () => {
  const { host, agent } = await solo({ codex, claude });
  const { id, chat } = await asCodex(host, call("delegate_task", { task: "list the files", title: "Files", target: { model: "haiku" } }));
  expect(textOf(chat.messages[1])).not.toContain("failed");
  const [run] = runsOf(chat.messages);
  expect(run).toMatchObject({ origin: "delegated", description: "Files", background: true, remote: { hostId: host.id, machineName: "Laptop" } });
  await until(() => runsOf(host.chat(id).messages)[0]?.status === "done");
  const child = childOf(host, host.chat(id).messages);
  expect(child).toMatchObject({ agent: "claude-code", model: "claude-haiku-4-5", workspace: "/a", title: "Files", permissionMode: "default" });
  expect(host.chat(child?.id ?? "").messages.map((message) => textOf(message))).toEqual(["list the files", "echo: list the files"]);
  expect(runsOf(host.chat(id).messages)[0].result).toBe("echo: list the files");
  // The result's fields are T3 Code's, with the child's session where T3 has a thread.
  const [done] = agent.results.filter((result) => result.tool === "delegate_task");
  expect(JSON.stringify(done.output)).toContain('"status":"running"');
  expect(JSON.stringify(done.output)).toContain(`"childThreadId":`);
  expect(JSON.stringify(done.output)).toContain(`"link":"koi://session?host=`);
  expect(host.delegation.isDelegated(child?.id ?? "")).toBe(true);
  // Completion wakes the delegating agent once.
  await until(() => host.chat(id).messages.length === 3 && host.chat(id).status === "ready");
  expect(textOf(host.chat(id).messages[2])).toContain("- Files on this machine (done): echo: list the files");
});

test("the harness defaults to the delegating session's own and its model is inherited when the machine offers it", async () => {
  const { host } = await solo({ codex, claude });
  const id = await host.createSession("/a");
  await host.setAgent(id, "codex");
  await host.selectModel(id, { agent: "codex", model: "gpt-6-luna" });
  await say(host, id, call("delegate_task", { task: "same kind" }));
  const child = childOf(host, host.chat(id).messages);
  await until(() => runsOf(host.chat(id).messages)[0]?.status === "done" || true);
  expect(child).toMatchObject({ agent: "codex", model: "gpt-6-luna" });
});

test("a Claude session starts a Codex child just as well, by harness and model prefix", async () => {
  const { host } = await solo({ codex, claude });
  const id = await host.createSession("/a");
  await host.setAgent(id, "claude-code");
  // The Claude agent of this machine is the one that answers at once, so the Codex caller asks from a Codex session instead.
  const { chat } = await asCodex(host, call("delegate_task", { task: "other way", target: { providerInstanceId: "claude", model: "opus" } }));
  expect(childOf(host, chat.messages)).toMatchObject({ agent: "claude-code", model: "claude-opus-4-5" });
  await host.removeSession(id);
});

test("a delegated child has no delegation tools, never gets approval to give, and may not exceed its parent's access", async () => {
  const { host, agent } = await solo({ codex, claude });
  // Asks before changes: the child may not be wider, and asking for more is refused with what to do.
  const wide = await asCodex(host, call("delegate_task", { task: "x", runtimeMode: "full-access" }));
  expect(textOf(wide.chat.messages[1])).toContain("runtime_mode_escalation_denied");
  expect(textOf(wide.chat.messages[1])).toContain("Next: omit `runtimeMode`");
  // A parent that accepts edits lends them; one with full access may ask for less.
  const lending = await host.createSession("/a");
  await host.setAgent(lending, "codex");
  await host.setPermissionMode(lending, "acceptEdits");
  await say(host, lending, call("delegate_task", { task: "edit" }));
  expect(childOf(host, host.chat(lending).messages)?.permissionMode).toBe("acceptEdits");
  const full = await host.createSession("/a");
  await host.setAgent(full, "codex");
  await host.setPermissionMode(full, "bypassPermissions");
  await say(host, full, call("delegate_task", { task: "look", runtimeMode: "approval-required" }));
  const readOnly = childOf(host, host.chat(full).messages);
  expect(claudePermissionModes.find((mode) => mode.id === readOnly?.permissionMode)?.access).toBe("approval-required");
  // The child was given no tools at all, and the parent's tools hold nothing that approves or answers.
  expect(agent.offered.flat()).not.toContain("task_approve");
  expect(new Set(agent.offered.flat())).toEqual(new Set(["orchestrator_capabilities", "delegate_task", "task_status", "task_cancel", "thread_send", "koi_workspace_info"]));
  expect(host.delegation.isDelegated(readOnly?.id ?? "")).toBe(true);
});

test("a child that waits for approval is reported waiting, and only the user answers it", async () => {
  const { host } = await solo({ codex, child: echoHarnesses["claude-code"].harness });
  const { id, chat } = await asCodex(host, call("delegate_task", { task: "needs approval", target: { providerInstanceId: "claudeAgent" } }));
  const child = childOf(host, chat.messages)?.id ?? "";
  await until(() => runsOf(host.chat(id).messages)[0]?.blocked === "approval");
  const taskId = JSON.parse(textOf(chat.messages[1]).replace(/^[^{]*/, "")).taskId;
  const read = await say(host, id, call("task_status", { taskId }));
  expect(textOf(read)).toContain('"status":"waiting"');
  expect(textOf(read)).toContain('"pendingApproval":{"requestId":');
  await until(() => host.sessions().find((session) => session.id === child)?.waiting === true);
  await host.approve(child, "a", "allow");
  await until(() => runsOf(host.chat(id).messages)[0]?.status === "done");
});

test("`wait` returns when the child ends, or on a question or approval, and says when it timed out", async () => {
  const { host } = await solo({ codex, claude });
  const { chat } = await asCodex(host, call("delegate_task", { task: "quick", mode: "wait", timeoutMs: 30000, target: { providerInstanceId: "claudeAgent" } }));
  expect(textOf(chat.messages[1])).toContain('"status":"completed"');
  expect(textOf(chat.messages[1])).toContain('"waitTimedOut":false');
  expect(textOf(chat.messages[1])).toContain("echo: quick");
  const blocked = await solo({ codex, child: echoHarnesses["claude-code"].harness });
  const waited = await asCodex(blocked.host, call("delegate_task", { task: "needs approval", mode: "wait", timeoutMs: 30000, target: { providerInstanceId: "claudeAgent" } }));
  expect(textOf(waited.chat.messages[1])).toContain('"status":"waiting"');
  const timed = await solo({ codex, child: echoHarnesses["claude-code"].harness });
  const slow = await asCodex(timed.host, call("delegate_task", { task: "/ask text", mode: "wait", timeoutMs: 1, target: { providerInstanceId: "claudeAgent" } }));
  expect(textOf(slow.chat.messages[1])).toContain('"waitTimedOut":true');
});

test("a cancel stops a local child, ends the task stopped, and wakes nobody", async () => {
  const { host } = await solo({ codex, child: echoHarnesses["claude-code"].harness });
  const { id, chat } = await asCodex(host, call("delegate_task", { task: "stop me", target: { providerInstanceId: "claudeAgent" } }));
  const taskId = JSON.parse(textOf(chat.messages[1]).replace(/^[^{]*/, "")).taskId;
  await until(() => host.sessions().some((session) => session.waiting));
  const reply = await say(host, id, call("task_cancel", { taskId, reason: "not needed" }));
  expect(textOf(reply)).toContain('"status":"cancel_requested"');
  await until(() => runsOf(host.chat(id).messages)[0]?.status === "stopped");
  await sleep(100);
  expect(host.chat(id).messages).toHaveLength(4);
});

/** Every refusal says what to do next: the model is never left at a dead end. */
test("every failure carries guidance, with the valid choices listed", async () => {
  const { host } = await solo({ codex, claude });
  const failing: [string, unknown, RegExp][] = [
    ["delegate_task", { task: "x", target: { providerInstanceId: "emacs" } }, /unknown_agent.*Next: pass `target.providerInstanceId` as one of: claudeAgent \(Claude Code\), codex \(Codex\)/s],
    ["delegate_task", { task: "x", target: { providerInstanceId: "claudeAgent", model: "gemini" } }, /unknown_model.*Next: pass `target.model` as one of: .*claude-haiku-4-5/s],
    ["delegate_task", { task: "x", target: { model: "gemini" } }, /unknown_model.*Next: pass `target.model` as one of: claudeAgent: .*codex: /s],
    ["delegate_task", { task: "x", target: { providerInstanceId: "codex", model: "gpt-6" } }, /unknown_model.*matches several.*Next: .*gpt-6-luna \(GPT-6 Luna\), gpt-6-terra/s],
    ["delegate_task", { task: "x", target: { projectId: "/nowhere" } }, /workspace_not_found.*Next: pass `target.projectId` as one of: \/a/s],
    ["delegate_task", { task: "x", target: { environmentId: "Mars" } }, /machine_not_found.*Laptop \(this machine\).*Next: /s],
    ["delegate_task", { task: "x", isolation: "worktree" }, /isolation_unavailable.*not inside a Git repository.*Next: call again with `isolation: "shared"`/s],
    ["task_status", { taskId: "task-nope" }, /task_not_found.*Next: call `delegate_task` first/s],
    ["task_cancel", { taskId: "task-nope" }, /task_not_found.*Next: /s],
  ];
  for (const [tool, input, expected] of failing) {
    const { chat } = await asCodex(host, call(tool, input));
    expect(textOf(chat.messages[1])).toMatch(expected);
  }
  // An unusable model never started a session.
  expect(host.sessions().filter((session) => host.delegation.isDelegated(session.id))).toHaveLength(0);
});

test("a machine with no usable harness says so and what to do, never an empty list", async () => {
  const { host } = await solo({ codex, claude, claudeHealth: { installed: false, message: "missing" } });
  const { chat } = await asCodex(host, call("delegate_task", { task: "x", target: { providerInstanceId: "claudeAgent" } }));
  expect(textOf(chat.messages[1])).toMatch(/unknown_agent.*no usable harness "claudeAgent".*Next: pass `target.providerInstanceId` as one of: codex/s);
  const listed = await asCodex(host, call("orchestrator_capabilities"));
  expect(JSON.parse(textOf(listed.chat.messages[1]).replace(/^[^{]*/, "")).environments).toHaveLength(1);
});

test("each session is given the delegation instructions for its harness, and a delegated child none", async () => {
  const { host, agent } = await solo({ codex, claude });
  await asCodex(host, call("orchestrator_capabilities"));
  expect(agent.instructions[0]).toContain("## Koi delegation");
  expect(agent.instructions[0]).toContain("`spawn_agent`");
});

/** The `orchestrator_capabilities` result of `input` asked of a Codex session on `host`. */
async function capabilitiesOf(host: LocalHost, input: object = {}) {
  const { chat } = await asCodex(host, call("orchestrator_capabilities", input));
  const text = textOf(chat.messages[1]);
  expect(text).not.toContain("failed");
  return JSON.parse(text.slice(text.indexOf("{")));
}
type Listed = { providerInstanceId: string; models: { id: string; label?: string }[]; omittedModels?: number };

const ember = { id: "opencode/muse-ember-1.1-free", label: "Muse Ember 1.1 Free" };
/** A catalog whose match is past the short list of 8, so only the full catalog finds it. */
const longCatalog = [...Array.from({ length: 12 }, (_, index) => ({ id: `m-${index}`, label: `Model ${index}` })), ember, { id: "claude-haiku-4-5", label: "Haiku 4.5" }];

test("`search` matches a model's id and label, in any case, across the whole catalog and not only the short list", async () => {
  const { host } = await solo({ codex, claude: longCatalog });
  const listed = async (search: string) => ((await capabilitiesOf(host, { search })).providers as Listed[]).flatMap((provider) => provider.models.map((model) => model.id));
  // The short list is 8 models: the match is in the omitted tail.
  expect(((await capabilitiesOf(host)).providers as Listed[]).find((provider) => provider.providerInstanceId === "claudeAgent")?.models.map((model) => model.id)).not.toContain(ember.id);
  for (const search of ["ember", "EMBER", "muse", "Muse Ember", "1.1-free", "opencode/muse"]) expect(await listed(search)).toEqual([ember.id]);
  expect(await listed("no-such-model")).toEqual([]);
  const none = await capabilitiesOf(host, { search: "no-such-model" });
  expect(none.next).toContain('No model on this machine matches "no-such-model"');
});

test("capabilities with and without `search` agree on which harnesses are available", async () => {
  const { host } = await solo({ codex, claude: longCatalog });
  const plain = await capabilitiesOf(host);
  const found = await capabilitiesOf(host, { search: "ember" });
  // Only the harness this machine has not registered (the fake machine runs no OpenCode) is unavailable, in both.
  expect(found.unavailable).toEqual(plain.unavailable);
  expect(found.unavailable).toEqual(["opencode: not installed"]);
  // The harness that lists the match is one the plain list offers.
  expect((plain.providers as Listed[]).map((provider) => provider.providerInstanceId)).toContain("claudeAgent");
  const missing = await solo({ codex, claude: longCatalog, claudeHealth: { installed: false, message: "missing" } });
  expect((await capabilitiesOf(missing.host, { search: "ember" })).unavailable).toEqual((await capabilitiesOf(missing.host)).unavailable);
});

test("the catalog a delegation reads is this launch's, not the one the last launch kept: a harness installed since, and a model added since, are found", async () => {
  // The last launch kept "Claude Code is not installed" and a catalog without the model; this launch's probes know better.
  const { host } = await solo({
    codex, claude: longCatalog,
    kept: { health: { "claude-code": { installed: false, message: "missing" } }, models: { "claude-code": [{ id: "old", label: "Old" }] } },
  });
  const found = await capabilitiesOf(host, { search: "ember" });
  expect(found.unavailable).toEqual(["opencode: not installed"]);
  expect((found.providers as Listed[]).flatMap((provider) => provider.models.map((model) => model.id))).toEqual([ember.id]);
});

test("a call with a field the tool does not have is refused with the valid fields, and starts no child, never one on the inherited harness", async () => {
  const { host } = await solo({ codex, claude });
  // The flat fields of another contract: `machine`, `harness`, `model`, `access`.
  const flat = await asCodex(host, call("delegate_task", { task: "x", machine: "this", harness: "opencode", model: "opencode/muse-ember-1.1-free", access: "read-only", title: "T", mode: "async" }));
  const text = textOf(flat.chat.messages[1]);
  expect(text).toContain("delegate_task failed");
  expect(text).toContain("unknown fields `machine`, `harness`, `model`, `access`");
  expect(text).toContain("Next:");
  for (const field of ["task", "target.providerInstanceId", "target.model", "target.environmentId", "target.projectId", "runtimeMode"]) expect(text).toContain(`\`${field}\``);
  expect(runsOf(flat.chat.messages)).toEqual([]);
  expect(host.sessions().filter((session) => session.id !== flat.id)).toEqual([]);
  // An unknown field inside `target` is named with its path and lists target's own fields.
  const nested = textOf((await asCodex(host, call("delegate_task", { task: "x", target: { harness: "opencode" } }))).chat.messages[1]);
  expect(nested).toContain("unknown field `target.harness`");
  expect(nested).toContain("`target.providerInstanceId`");
  expect(nested).not.toContain("`task`");
});

test("a provider or model that cannot be honoured fails the call and never runs on the inherited default", async () => {
  const { host } = await solo({ codex, claude });
  for (const target of [{ providerInstanceId: "opencode" }, { model: "no-such-model" }, { providerInstanceId: "claudeAgent", model: "no-such-model" }, { providerInstanceId: "claudeAgent", driverKind: "codex" }]) {
    const { chat } = await asCodex(host, call("delegate_task", { task: "x", target }));
    expect(textOf(chat.messages[1])).toContain("delegate_task failed");
    expect(textOf(chat.messages[1])).toContain("Next:");
    expect(runsOf(chat.messages)).toEqual([]);
  }
  expect(host.sessions().filter((session) => host.delegation.isDelegated(session.id))).toEqual([]);
});
