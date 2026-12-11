// Fakes for delegation tests: an agent that calls a host tool on request, and a machine pair joined in process.
import { SessionStore } from "koi-store";
import { expect } from "nsh/test";
import { sessionStore } from "../session-store";
import { claudePermissionModes } from "../../harness/claude-code";
import { defineHarness, finishTurn, type Harness, type HarnessModel, type Health, noHostTools, promptContent, startTurn } from "../../harness/define";
import { deferred } from "../../lib/deferred";
import { echoHarnesses, until } from "../../sync/testing";
import type { Agent, Harnesses } from "../agents";
import { type Admit, connect, serve } from "../../sync";
import { loopback } from "../../sync/loopback";
import { signal, Storage } from "nsh";
import { hostStorage } from "../storage";
import { capabilitiesResult, delegateTaskResult, taskCancelResult, threadSendResult } from "./contract";
import { toolSpecs } from "../tools";
import { delegationTools } from "./tools";
import { createLedger } from "./ledger";
import { createPolicy } from "./policy";
import { createDelegation } from "./service";
import { z } from "zod";
import type { SandboxSession, SpawnOptions } from "../../harness/sandbox";
import { type Connection, createHost, type Host, type HostLinks, type LocalHost } from "..";
import { fakeSystem } from "../testing";
import type { AgentMessage } from "../messages";

/**
 * An agent that offers what the host gave it, and calls the host tool a prompt `call <tool> <json>` names (any other
 * prompt it answers with its words), then says what the tool returned. `offered` lists the tool names each turn had.
 * `hold` may return a promise for a prompt: that answer waits for it, a child that runs until the test lets it end.
 */
export function caller(models: HarnessModel[] = [], hold?: (prompt: string) => Promise<void> | undefined) {
  const offered: string[][] = [];
  /** The instructions each turn was given with its tools. */
  const instructions: (string | undefined)[] = [];
  const results: { tool: string; output: unknown; isError: boolean }[] = [];
  let calls = 0;
  const harness = defineHarness("caller", () => ({
    async promptTurn(options) {
      const { emit } = options;
      startTurn(options, "caller");
      offered.push(options.tools.map(({ name }) => name));
      instructions.push(options.instructions);
      const text = promptContent(options.prompt);
      const call = typeof text === "string" ? /^call (\w+) (.*)$/s.exec(text) : null;
      const done = deferred<void>();
      const say = (words: string) => {
        emit({ type: "text-start", id: "t" });
        emit({ type: "text-delta", id: "t", delta: words });
        emit({ type: "text-end", id: "t" });
        finishTurn(emit, { unified: "stop", raw: "stop" });
        done.resolve();
      };
      if (!call) {
        const words = `caller: ${typeof text === "string" ? text : "files"}`;
        const held = typeof text === "string" ? hold?.(text) : undefined;
        if (held) void held.then(() => say(words));
        else say(words);
      } else emit({ type: "tool-call", toolCallId: `call-${++calls}`, toolName: call[1], input: call[2], providerExecuted: false, dynamic: true });
      return {
        done: done.promise,
        submitToolApproval: async () => {},
        async submitToolResult({ output, isError, toolCallId }) {
          results.push({ tool: call?.[1] ?? toolCallId, output, isError: isError === true });
          say(`${call?.[1]} ${isError ? "failed" : "returned"}: ${typeof output === "string" ? output : JSON.stringify(output)}`);
        },
      };
    },
    state: () => ({}),
    close() {},
  }), { supportsHostTools: true, permissionModes: claudePermissionModes, models: async () => models });
  return { harness, offered, instructions, results };
}

/** An agent that answers `echo: <prompt>` and finishes at once, reporting 12,400 tokens: a child that completes without asking. */
export const plainWith = (models: HarnessModel[] = [], health: Health = { installed: true, message: "Ready" }) => defineHarness("plain", () => ({
  async promptTurn(options) {
    const { emit } = options;
    startTurn(options, "plain");
    const text = promptContent(options.prompt);
    emit({ type: "text-start", id: "t" });
    emit({ type: "text-delta", id: "t", delta: `echo: ${typeof text === "string" ? text : "files"}` });
    emit({ type: "text-end", id: "t" });
    finishTurn(emit, { unified: "stop", raw: "stop" }, {
      inputTokens: { total: 11_200, noCache: 9_200, cacheRead: 2_000, cacheWrite: 0 },
      outputTokens: { total: 1_200, text: 900, reasoning: 300 },
    });
    return { done: Promise.resolve(), submitToolApproval: async () => {}, submitToolResult: noHostTools };
  },
  state: () => ({}),
  close() {},
}), { permissionModes: claudePermissionModes, models: async () => models, health: async () => health });
export const plain = plainWith();
export const plainHarnesses = { "claude-code": { harness: plain }, codex: { harness: plain } };

const admit: Admit = (secret) => (secret === "424242" ? "token" : undefined);

let machines = 0;
/** The git remotes `fake`'s workspaces answer, by path. */
export const remotesScript = (remotes: Record<string, string>) => (argv: string[]) => {
  if (argv[0] !== "git") return undefined;
  const remote = remotes[argv[2]];
  return remote ? { stdout: `remote.origin.url ${remote}\n` } : { exitCode: 1 };
};

/** `host` as a flaky link: while `connection` is not `connected`, starting and stopping fail as an unreachable machine does; `fail` makes the next calls fail once each. */
export function unreliable(host: Host) {
  const connection = signal<Connection>("connected");
  const failures: string[] = [];
  const calls: string[] = [];
  const gate = <Args extends unknown[], Result>(name: string, call: (...args: Args) => Result) => (...args: Args): Result => {
    if (connection() !== "connected") throw new Error(`${host.name} is offline`);
    if (failures.includes(name)) {
      failures.splice(failures.indexOf(name), 1);
      throw new Error("The connection was lost");
    }
    calls.push(name);
    return call(...args);
  };
  const linked: Host = { ...host, connection, startTask: gate("startTask", host.startTask), stop: gate("stop", host.stop) };
  return { host: linked, connection, calls, fail: (name: string) => void failures.push(name) };
}

/**
 * Two hosts joined in process: `source`, whose agent is a `caller`, and `target`, a machine reached through a real sync
 * mirror (behind `link`, which can fail), as a paired machine is. `source` may delegate to `target` once its policy says
 * so. `restart` is a new `source` over the same kept state, as after a relaunch.
 */
export async function pair(options: { source?: string; target?: string; links?: Partial<HostLinks>; sourceRemote?: string; targetRemotes?: Record<string, string>; /** The target's agents: ones that finish at once (default), or `echoHarnesses`, whose turn waits for an approval. */ agents?: Harnesses } = {}) {
  const n = ++machines;
  const agent = caller();
  const sourceSystem = fakeSystem({ home: "/home/a", script: remotesScript({ "/a": options.sourceRemote ?? "git@github.com:Me/Repo.git" }) });
  const targetSystem = fakeSystem({ home: "/home/b", script: remotesScript(options.targetRemotes ?? { "/work": "https://user:pw@github.com/me/repo" }) });
  const target = createHost(`target-${n}`, options.target ?? "Studio", options.agents ?? plainHarnesses, targetSystem.system, sessionStore(`target-${n}`, SessionStore.inMemory()));
  await target.addWorkspace("/work");
  const [here, there] = loopback();
  serve(target, here, admit);
  const mirror = await connect(there, "424242");
  const link = unreliable(mirror);
  const kept = SessionStore.inMemory();
  const makeSource = () => createHost(`source-${n}`, options.source ?? "Laptop", { "claude-code": { harness: agent.harness }, codex: { harness: agent.harness } }, sourceSystem.system, sessionStore(`source-${n}`, kept), {
    hosts: () => [link.host], poll: 10, quiet: 400, backoff: () => 10, startWait: 3000, ...options.links,
  });
  const source = makeSource();
  await source.addWorkspace("/a");
  return { source, target, mirror, link, agent, restart: makeSource };
}

/**
 * One machine on its own, with no paired machine: its Codex agent is a `caller` (so a session asks it to call tools) and its
 * Claude Code agent a child that answers at once, each with the models given. A child of this machine runs here.
 */
export async function solo(options: { codex?: HarnessModel[]; claude?: HarnessModel[]; claudeHealth?: Health; /** The Claude Code agent, instead of one that answers at once. */ child?: Harness; name?: string; /** An ACP agent (`opencode`) answered by a fake peer: its harness and the sandbox whose processes speak ACP. */ opencode?: { harness: Harness; sandbox: SandboxSession };
  /** What the last launch kept of the catalog, as the machine had it before this launch's probes answer: health of all agents, and models by agent. */
  kept?: { health?: Partial<Record<Agent, Health>>; models?: Partial<Record<Agent, HarnessModel[]>> } } = {}) {
  const n = ++machines;
  for (const [agent, health] of Object.entries(options.kept?.health ?? {})) await Storage.setItem(`host:solo-${n}:health:${agent}`, JSON.stringify(health));
  for (const [agent, models] of Object.entries(options.kept?.models ?? {})) await Storage.setItem(`host:solo-${n}:models:${agent}`, JSON.stringify(models));
  const agent = caller(options.codex ?? []);
  const fake = fakeSystem({ home: "/home/a", script: remotesScript({ "/a": "git@github.com:Me/Repo.git" }) }).system;
  const { opencode } = options;
  // A process with input is the fake ACP agent's; everything else the machine in memory.
  const system = opencode ? { ...fake, sandbox: { ...fake.sandbox, spawn: ((spawnOptions: SpawnOptions) => (spawnOptions.stdin ? opencode.sandbox.spawn(spawnOptions) : fake.sandbox.spawn(spawnOptions))) as SandboxSession["spawn"] } } : fake;
  const host = createHost(`solo-${n}`, options.name ?? "Laptop", { codex: { harness: agent.harness }, "claude-code": { harness: options.child ?? plainWith(options.claude ?? [], options.claudeHealth) }, ...(opencode ? { opencode: { harness: opencode.harness } } : {}) }, system, sessionStore(`solo-${n}`, SessionStore.inMemory()), {
    hosts: () => [], poll: 10, quiet: 400, backoff: () => 10, startWait: 3000,
  });
  await host.addWorkspace("/a");
  return { host, agent };
}

/** Runs `prompt` in a new session of `host` (its `agent`, if given) in `workspace` and waits for the reply to settle. */
export async function ask(host: LocalHost, prompt: string, workspace = "/a", agent?: Agent) {
  const id = await host.createSession(workspace);
  if (agent) await host.setAgent(id, agent);
  await host.send(id, prompt);
  const chat = host.chat(id);
  await until(() => chat.status === "ready" && chat.messages.length >= 2);
  return { id, chat };
}

/** Sends `prompt` to `id` and returns the reply that follows, once the session is quiet. */
export async function say(host: LocalHost, id: string, prompt: string) {
  const chat = host.chat(id);
  const before = chat.messages.length;
  await host.send(id, prompt);
  await until(() => chat.status === "ready" && chat.messages.length >= before + 2);
  return chat.messages[before + 1];
}

const taskResult = z.object({ taskId: z.string() });
/** The task id `delegate_task` answered in the newest reply that holds it. */
export const taskIdOf = (messages: AgentMessage[]) =>
  messages.flatMap((message) => message.parts.flatMap((part) => (part.type === "dynamic-tool" && part.toolName === "delegate_task" && part.state === "output-available" ? [taskResult.parse(part.output).taskId] : []))).at(-1) ?? "";

export const textOf = (message?: AgentMessage) => message?.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("|") ?? "";
export const runsOf = (messages: AgentMessage[]) => messages.flatMap((message) => message.parts.flatMap((part) => (part.type === "data-subagent" ? [part.data] : [])));
export { expect, until };

/**
 * What the delegation tools expose, as one JSON value: each tool's description, annotations, input JSON Schema and result JSON
 * Schema. `t3-contract.snapshot.json` holds the reviewed copy; a change to the contract shows as a diff of that file.
 */
export async function contractSnapshot() {
  const specs = await toolSpecs(delegationTools(stubDelegation(), "s"));
  const results = { orchestrator_capabilities: capabilitiesResult, delegate_task: delegateTaskResult, task_status: delegateTaskResult, task_cancel: taskCancelResult, thread_send: threadSendResult };
  return Object.fromEntries(specs.map(({ name, description, annotations, inputSchema }) => [name, {
    description, annotations, inputSchema, outputSchema: z.toJSONSchema(results[name as keyof typeof results], { io: "output" }),
  }]));
}

/** A delegation service over an empty machine named Me, whose sessions are all at full access, for tests of the handler alone. */
export const stubDelegation = (delegated: string[] = []) => {
  const id = `stub-${++stubs}`;
  const storage = hostStorage(id);
  const kept = sessionStore(id, SessionStore.inMemory());
  const local = createHost(id, "Me", plainHarnesses, fakeSystem({ home: "/home/me" }).system, kept);
  return createDelegation({
    self: { id, name: "Me" }, hosts: () => [], local: () => local, ledger: createLedger(kept), policy: createPolicy(storage), isDelegated: (session) => delegated.includes(session),
    bridge: { workspaceOf: () => "/w", access: () => "full", callerOf: () => undefined, workspaceIdentity: async () => undefined, report: async () => {}, ended: async () => {}, acknowledge() {} },
  });
};


let stubs = 0;
