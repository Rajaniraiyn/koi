// An ACP agent (OpenCode) as a delegation target: listed with its models, one permission rung and the constraint that
// Koi cannot cap it, and a child started on it is an ordinary session the follower completes. Fake ACP peers only: no
// `opencode` process and no model turn.
import { expect, test } from "nsh/test";
import { acpSandbox, type Peer, type Rpc } from "../../harness/acp-testing";
import { createAcpHarness } from "../../harness/acp";
import { accessOfMode, permissionModesIn } from "../../harness/access";
import { agents } from "../agents";
import { ask, runsOf, say, solo, textOf, until } from "./testing";

const claude = [{ id: "claude-haiku-4-5", label: "Haiku 4.5", isDefault: true }];
const codex = [{ id: "gpt-6-luna", label: "GPT-6 Luna", isDefault: true }];
const call = (tool: string, input: unknown = {}) => `call ${tool} ${JSON.stringify(input)}`;

/** An OpenCode-like agent of ACP `version`: two models, build and plan modes, and a prompt it answers with `said`. */
function opencodeLike(version: 1 | 2, said: string, modes: [string, string][] = [["build", "Build"], ["plan", "Plan"]]) {
  const key = version === 1 ? "id" : "configId";
  const options = () => [
    { [key]: "model", name: "Model", category: "model", type: "select", currentValue: "opencode/big-pickle", options: [{ value: "opencode/big-pickle", name: "OpenCode / Big Pickle" }, { value: "opencode/flint-40b-free", name: "OpenCode / Flint 40B Free" }] },
    { [key]: "mode", name: "Session Mode", category: "mode", type: "select", currentValue: "build", options: modes.map(([value, name]) => ({ value, name })) },
  ];
  const peer: Peer = (request: Rpc, send) => {
    const reply = (result: unknown) => send({ id: request.id, result });
    const update = (change: object) => send({ method: "session/update", params: { sessionId: "native", update: change } });
    if (request.method === "initialize") reply(version === 1 ? { protocolVersion: 1, agentInfo: { name: "OpenCode", version: "2.4.6" }, agentCapabilities: {} } : { protocolVersion: 2, info: { name: "OpenCode", version: "2.4.6" }, capabilities: {} });
    if (request.method === "session/new") reply({ sessionId: "native", configOptions: options() });
    if (request.method === "session/set_config_option") reply({ configOptions: options() });
    if (request.method === "session/prompt" && version === 1) {
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: said } });
      reply({ stopReason: "end_turn" });
    }
    if (request.method === "session/prompt" && version === 2) {
      update({ sessionUpdate: "user_message_chunk", messageId: "user-1", content: { type: "text", text: "task" } });
      reply({ messageId: "user-1" });
      update({ sessionUpdate: "state_update", state: "running" });
      update({ sessionUpdate: "agent_message_chunk", messageId: "agent-1", content: { type: "text", text: said } });
      update({ sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" });
    }
  };
  const fake = acpSandbox(peer);
  const harness = createAcpHarness({ id: "opencode", command: ["opencode", "acp"], install: "Install OpenCode.", protocol: version });
  return { harness, sandbox: fake.sandbox, requests: fake.requests };
}

for (const version of [1, 2] as const) {
  test(`ACP v${version}: capabilities list OpenCode with its models, one rung, and what Koi cannot cap`, async () => {
    const { host } = await solo({ codex, claude, opencode: opencodeLike(version, "done") });
    const { chat } = await ask(host, call("orchestrator_capabilities"), "/a", "codex");
    const result = JSON.parse(textOf(chat.messages[1]).replace(/^[^{]*/, ""));
    const provider = result.providers.find((each: { driverKind: string }) => each.driverKind === "opencode");
    expect(provider).toMatchObject({ providerInstanceId: "opencode", displayName: "OpenCode", runtimeModes: ["approval-required"], canRunChildTask: true });
    expect(provider.models.map((model: { id: string }) => model.id)).toEqual(["opencode/big-pickle", "opencode/flint-40b-free"]);
    expect(provider.constraints.join(" ")).toContain("Koi cannot cap them");
    // The agent's own modes, each with its rung.
    expect(provider.constraints).toContain("Modes: Build (approval-required), Plan (read-only). A child gets the widest mode within its access.");
  });

  test(`ACP v${version}: a mode the table does not know reads as approval-required and is said to be unmapped`, async () => {
    const { host } = await solo({ codex, claude, opencode: opencodeLike(version, "done", [["build", "Build"], ["turbo", "Turbo"]]) });
    const { chat } = await ask(host, call("orchestrator_capabilities"), "/a", "codex");
    const provider = JSON.parse(textOf(chat.messages[1]).replace(/^[^{]*/, "")).providers.find((each: { driverKind: string }) => each.driverKind === "opencode");
    expect(provider.constraints).toContain("Modes: Build (approval-required), Turbo (approval-required). A child gets the widest mode within its access.");
    expect(provider.constraints).toContain("Unmapped mode (Turbo) treated as approval-required.");
    expect(provider.runtimeModes).toEqual(["approval-required"]);
  });

  test(`ACP v${version}: a read-only parent delegates to the agent's plan mode, and an asking parent to its build mode`, async () => {
    const acp = opencodeLike(version, "planned");
    const { host } = await solo({ codex, claude, opencode: acp });
    const readOnly = await host.createSession("/a");
    await host.setAgent(readOnly, "codex");
    await host.setPermissionMode(readOnly, "plan");
    await say(host, readOnly, call("delegate_task", { task: "look around", target: { driverKind: "opencode" } }));
    const child = host.sessions().find((session) => session.id === runsOf(host.chat(readOnly).messages)[0]?.remote?.sessionId);
    expect(child).toMatchObject({ agent: "opencode", permissionMode: "plan" });
    await until(() => runsOf(host.chat(readOnly).messages)[0]?.status === "done");
    // The child session was put in the agent's plan mode through the normal ACP path before its prompt.
    const modeSets = acp.requests.filter(({ method, params }) => method === "session/set_config_option" && params?.value === "plan");
    expect(modeSets).toHaveLength(1);
    expect(acp.requests.findIndex((request) => request === modeSets[0])).toBeLessThan(acp.requests.findIndex(({ method }) => method === "session/prompt"));
    // A read-only mode reads as the read-only rung: the child's own access is the mode's.
    expect(accessOfMode(permissionModesIn(agents.opencode.harness, host.sessions().find((session) => session.id === child?.id)?.nativeOptions), "plan")).toBe("read-only");
    const asking = await host.createSession("/a");
    await host.setAgent(asking, "codex");
    await host.setPermissionMode(asking, "default");
    await say(host, asking, call("delegate_task", { task: "build it", target: { driverKind: "opencode" } }));
    await until(() => runsOf(host.chat(asking).messages)[0]?.status === "done");
    const built = host.sessions().find((session) => session.id === runsOf(host.chat(asking).messages)[0]?.remote?.sessionId);
    expect(built?.permissionMode).toBe("build");
  });

  test(`ACP v${version}: a Codex session delegates to an OpenCode child and the follower completes it`, async () => {
    const acp = opencodeLike(version, "opencode finished");
    const { host } = await solo({ codex, claude, opencode: acp });
    const { id, chat } = await ask(host, call("delegate_task", { task: "do the thing", title: "Thing", target: { driverKind: "opencode", model: "flint" } }), "/a", "codex");
    expect(textOf(chat.messages[1])).not.toContain("failed");
    const text = textOf(chat.messages[1]);
    expect(JSON.parse(text.replace(/^[^{]*/, ""))).toMatchObject({ providerInstanceId: "opencode" });
    await until(() => runsOf(host.chat(id).messages)[0]?.status === "done");
    const [run] = runsOf(host.chat(id).messages);
    expect(run).toMatchObject({ origin: "delegated", agentType: "opencode", result: "opencode finished" });
    const child = host.sessions().find((session) => session.id === run.remote?.sessionId);
    expect(child).toMatchObject({ agent: "opencode", model: "opencode/flint-40b-free", permissionMode: "build", workspace: "/a" });
    expect(host.delegation.isDelegated(child?.id ?? "")).toBe(true);
    // The child went through the normal ACP path: it chose the model on the agent and prompted it once.
    expect(acp.requests.filter(({ method }) => method === "session/prompt")).toHaveLength(1);
    expect(acp.requests.find(({ method }) => method === "session/set_config_option")?.params).toMatchObject({ value: "opencode/flint-40b-free" });
    // Completion wakes the delegating agent.
    await until(() => host.chat(id).messages.length === 3 && host.chat(id).status === "ready");
    expect(textOf(host.chat(id).messages[2])).toContain("opencode finished");
  });
}
