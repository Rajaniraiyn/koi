// Codex as an AI SDK harness, on `codex app-server`: one server per sandbox
// runs every Codex session in it (any workspace), over JSON-RPC on stdio.
// Settings are the server's own `ThreadStartParams`. Its types are generated
// from the installed CLI by `bun install` (codex-protocol/). An agent Codex
// spawns (its collab tools, `spawnAgent`) runs in a thread of its own: its
// notifications come to its parent's session, and its items go under the
// spawn's call as that subagent's steps (`nestUnder`).
import type { HarnessV1CallWarning, HarnessV1PromptTurnOptions } from "@ai-sdk/harness";
import type { JSONValue, LanguageModelV4Usage } from "@ai-sdk/provider";
import type { Experimental_SandboxSession as SandboxSession } from "@ai-sdk/provider-utils";
import type { ToolSet } from "ai";
import { Lock, PenLine, ShieldCheck, ShieldOff } from "nsh-icon-lucide";
import { z } from "zod";
import type { ClientRequest, InitializeResponse, ServerNotification, ServerRequest, WebSearchItem } from "./codex-protocol";
import type { JsonValue } from "./codex-protocol/serde_json/JsonValue";
import type {
  ApprovalsReviewer, AskForApproval, CollabAgentStatus, CommandExecutionApprovalDecision, FileChangeApprovalDecision, GetAccountResponse, ModelListResponse, SandboxMode, SandboxPolicy,
  SkillMetadata, SkillsListResponse, ThreadItem, ThreadResumeResponse, ThreadStartParams, ThreadStartResponse, TokenUsageBreakdown, TurnPlanUpdatedNotification, TurnStartResponse,
  ThreadCompactStartResponse, ThreadUnsubscribeResponse, TurnInterruptResponse, TurnSteerResponse, UserInput,
} from "./codex-protocol/v2";
import { type AdapterTurn, adapterTurn, defineHarness, type Emit, type Health, nestUnder, noHostTools, type PermissionMode, promptContent, type SlashCommand, startTurn, subagentPart } from "./define";
import { codexMentions } from "./mentions";
import { lines } from "./sandbox";
import { common, native, toolNamer } from "./tools";

type Params<M extends Method> = Extract<ClientRequest, { method: M }>["params"];
type Incoming = ServerNotification | ServerRequest;
type Reply = { id: number; result?: unknown; error?: { message: string } };
/** What each request Koi sends answers (the protocol has no map from method to response). */
type Responses = {
  initialize: InitializeResponse;
  "thread/start": ThreadStartResponse;
  "thread/resume": ThreadResumeResponse;
  "thread/unsubscribe": ThreadUnsubscribeResponse;
  "thread/compact/start": ThreadCompactStartResponse;
  "turn/start": TurnStartResponse;
  "turn/steer": TurnSteerResponse;
  "turn/interrupt": TurnInterruptResponse;
  "model/list": ModelListResponse;
  "skills/list": SkillsListResponse;
  "account/read": GetAccountResponse;
};
type Method = keyof Responses & ClientRequest["method"];
/** The turn a notification or request is about, where it names one. */
const turnIdOf = (message: Incoming) =>
  message.method === "turn/completed" ? message.params.turn.id : message.params && "turnId" in message.params ? message.params.turnId : undefined;

/**
 * One `codex app-server` per sandbox, shared by every Codex session in it, from its first use until it exits: then the
 * next use starts another (a server that fails to start is forgotten too).
 */
const servers = new WeakMap<SandboxSession, Promise<Server>>();

function server(sandbox: SandboxSession) {
  const known = servers.get(sandbox);
  if (known) return known;
  const started = connect(sandbox);
  servers.set(sandbox, started);
  const forget = () => void (servers.get(sandbox) === started && servers.delete(sandbox));
  started.then((codex) => codex.exited.then(forget), forget);
  return started;
}

/** Why a server's requests fail once it is gone, and its running turn with them. */
export const codexExited = "Codex stopped unexpectedly. Retry resumes the conversation.";

/** What Codex answers about a thread it does not have: not loaded on this server (`turn/start`), or never saved, as a thread with no turn yet is not (`thread/resume`). */
const notLoaded = (error: unknown) => error instanceof Error && error.message.startsWith("thread not found:");
const neverSaved = (error: unknown) => error instanceof Error && error.message.startsWith("no rollout found");

async function connect(sandbox: SandboxSession) {
  const child = await sandbox.spawn({ command: "codex app-server", stdin: true });
  const stdin = child.stdin.getWriter();
  // Each reply's result is the response its request's method gives (`Responses`): the JSON line is typed where it is read.
  const pending = new Map<number, { resolve(result: unknown): void; reject(error: Error): void }>();
  const threads = new Map<string, (message: Incoming) => void>();
  let next = 0;
  /** Set once the server is gone: it exited, or takes no more input. */
  let gone = false;
  let exit = () => {};
  const exited = new Promise<void>((resolve) => (exit = resolve));
  /** The server is gone: what waits on it fails, and so does what asks it later. */
  const end = () => {
    if (gone) return;
    gone = true;
    pending.forEach(({ reject }) => reject(new Error(codexExited)));
    pending.clear();
    exit();
    void child.kill();
  };
  // A server that takes no more input is gone, as one that exited.
  const write = (message: object) => void stdin.write(new TextEncoder().encode(`${JSON.stringify(message)}\n`)).catch(end);

  const request = <M extends Method>(method: M, params: Params<M>) =>
    new Promise<Responses[M]>((resolve, reject) => {
      if (gone) return reject(new Error(codexExited));
      const id = next++;
      pending.set(id, { resolve, reject });
      write({ id, method, params });
    });

  (async () => {
    for await (const line of lines(child.stdout)) {
      const message: Incoming | Reply = JSON.parse(line);
      if ("method" in message) {
        // A spawned agent's thread is its parent's news: the parent's session takes it on.
        const threadId =
          message.method === "thread/started" ? message.params.thread.parentThreadId
          : message.params && "threadId" in message.params ? message.params.threadId
          : null;
        if (threadId) threads.get(threadId)?.(message);
        continue;
      }
      const reply = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reply?.reject(new Error(message.error.message));
      else reply?.resolve(message.result);
    }
  })().then(end, end);

  const initialized = await request("initialize", { clientInfo: { name: "koi", title: "Koi", version: "0.1.0" }, capabilities: null });
  write({ method: "initialized" });
  return {
    /** The server's `codex_cli_rs/<version> (...)` user agent. */
    userAgent: initialized.userAgent,
    /** Resolves once the server is gone: every thread opened on it is gone with it. */
    exited,
    request,
    respond: (id: ServerRequest["id"], result: object) => write({ id, result }),
    reject: (id: ServerRequest["id"], message: string) => write({ id, error: { code: -32601, message } }),
    listen(threadId: string, listener: (message: Incoming) => void) {
      threads.set(threadId, listener);
      return () => threads.delete(threadId);
    },
  };
}
type Server = Awaited<ReturnType<typeof connect>>;

/** Codex's own approval presets (its `/approvals` menu), plus its auto-reviewer; sent on every `turn/start`. */
type Preset = { approvalPolicy: AskForApproval; sandbox: SandboxMode; approvalsReviewer: ApprovalsReviewer };
const presets = {
  "read-only": { approvalPolicy: "on-request", sandbox: "read-only", approvalsReviewer: "user" },
  auto: { approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "user" },
  "auto-review": { approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "auto_review" },
  "full-access": { approvalPolicy: "never", sandbox: "danger-full-access", approvalsReviewer: "user" },
} as const satisfies Record<string, Preset>;
type CodexMode = keyof typeof presets;
const codexPermissionModes = [
  { id: "read-only", label: "Read Only", description: "Codex can read files in the current workspace. Approval is required to edit files or access the internet.", icon: Lock },
  { id: "auto", label: "Auto", description: "Codex can read and edit files in the current workspace, and run commands. Approval is required to access the internet or edit other files.", icon: PenLine, isDefault: true },
  { id: "auto-review", label: "Auto-review", description: "As Auto, with approval requests routed through Codex's automatic review.", icon: ShieldCheck },
  { id: "full-access", label: "Full Access", description: "Codex can edit files outside this workspace and access the internet without asking for approval. Exercise caution when using.", icon: ShieldOff, dangerous: true },
] as const satisfies readonly PermissionMode<CodexMode>[];
const specModes = { "allow-reads": "read-only", "allow-edits": "auto", "allow-all": "full-access" } as const satisfies Record<string, CodexMode>;
/** A sandbox mode as the policy `turn/start` takes. */
const sandboxPolicy = (mode: SandboxMode): SandboxPolicy =>
  mode === "read-only" ? { type: "readOnly", networkAccess: false }
  : mode === "workspace-write" ? { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false }
  : { type: "dangerFullAccess" };

type Item<T extends ThreadItem["type"]> = Extract<ThreadItem, { type: T }>;
type Command = Item<"commandExecution">;
type FileChange = Item<"fileChange">;
type Collab = Item<"collabAgentToolCall">;

/** Codex's tools as the UI sees them, typed by its generated protocol: common names (and native names) as the official adapter gives them. */
export const codexTools = {
  bash: common<Pick<Command, "command"> & Partial<Pick<Command, "cwd" | "commandActions">>, { output: Command["aggregatedOutput"] } & Pick<Command, "exitCode" | "status">>()("bash", "shell", "bash"),
  webSearch: common<Pick<WebSearchItem, "query"> & Partial<Pick<WebSearchItem, "action">>, Pick<WebSearchItem, "action" | "results">>()("webSearch", "web_search", "readonly"),
  fileChange: native<Pick<FileChange, "changes">, Pick<FileChange, "status">>(),
  update_plan: native<Pick<TurnPlanUpdatedNotification, "explanation" | "plan">, Pick<TurnPlanUpdatedNotification, "plan">>(),
  /** An agent it spawned (its `spawnAgent` collab tool, or a sub-agent's activity): the call its subagent's steps go under. */
  spawnAgent: native<Pick<Collab, "prompt" | "model" | "reasoningEffort"> & { agentPath?: string }, Pick<Collab, "status" | "receiverThreadIds">>(),
} as const satisfies ToolSet;
const nameTool = toolNamer(codexTools);

const lifecycleStateSchema = z.object({ threadId: z.string().optional() });

/** A session's thread, open on a running server. */
type Opened = { codex: Server; threadId: string };

type CodexTurn = { run: AdapterTurn; id?: string; usage?: TokenUsageBreakdown; seen?: number; plans: number };

/** A spawned agent's thread: the spawn call its steps go under (none until known: its notifications wait in `early`), and its last words, its report. */
type Child = { parent?: string; early: Incoming[]; stop: () => void; said?: string; nickname?: string };

/** A JSON schema as the JSON Codex takes; none where it is not JSON. */
function jsonOf(schema: unknown): JsonValue | undefined {
  const json = z.json().safeParse(schema);
  return json.success ? json.data : undefined;
}

/** The `harnessMetadata.codex` of a turn's `finish`. */
export type CodexFinishMetadata = { threadId: string; turnId: string };

export const createCodex = (settings: Omit<ThreadStartParams, "cwd"> = {}) =>
  defineHarness(
    "codex",
    (start, resumed, events) => {
      let threadId = resumed?.threadId;
      let model = settings.model ?? undefined;
      let opened: Promise<Opened> | undefined;
      /** What the next turn's start tells (its `warnings`): that its thread started afresh. */
      const notices: HarnessV1CallWarning[] = [];
      /** The running turn: its id once `turn/start` answers, the usage summed so far, its plan updates. */
      let turn: CodexTurn | undefined;
      /** Turns stopped here: what Codex still sends of them is dropped. */
      const stopped = new Set<string>();
      let stopListening = () => {};
      let compacting = false;
      const streaming = new Set<string>(); // text and reasoning items mid-stream
      const approvals = new Map<string, ServerRequest["id"]>();
      /** Spawned agents' threads, by id. */
      const children = new Map<string, Child>();
      /** Spawn calls whose agent's thread is not known yet, oldest first. */
      const spawning: string[] = [];
      /** Steers Codex accepted and has not reported taking in, by their `clientUserMessageId`. */
      const steers = new Map<string, () => void>();
      let mode: CodexMode = start.permissionMode ? specModes[start.permissionMode] : "auto";

      /**
       * The session's thread, open on a running server: resumed (`thread/resume`) if it has one, else started; opened
       * on first use, and again once it is lost (`lost`). A thread Codex never saved (no turn reached it before its
       * server went) has nothing to resume: a new one starts, and the next turn's start says so.
       */
      function thread(instructions?: string) {
        if (opened) return opened;
        const opening: Promise<Opened> = (async () => {
          const codex = await server(start.sandboxSession);
          const params = { ...presets[mode], ...settings, cwd: start.sessionWorkDir, developerInstructions: settings.developerInstructions ?? instructions };
          const resume = threadId && codex.request("thread/resume", { ...params, threadId }).catch((error) => {
            if (!neverSaved(error)) throw error;
            notices.push({ type: "other", message: "Codex had not saved this conversation before it stopped: it starts afresh." });
            return undefined;
          });
          const response = (await resume) || (await codex.request("thread/start", params));
          threadId = response.thread.id;
          model = response.model;
          if (response.thread.name) events.title(response.thread.name);
          stopListening = codex.listen(threadId, (message) => handle(codex, message));
          void codex.exited.then(() => opened === opening && lost(new Error(codexExited)));
          return { codex, threadId };
        })();
        opened = opening;
        opening.catch(() => opened === opening && (opened = undefined));
        return opening;
      }

      /**
       * The thread is no longer open (its server exited, Codex closed it, or the session did): what followed it stops,
       * the running turn fails with `error`, and the next turn opens it again.
       */
      function lost(error: Error) {
        opened = undefined;
        stopListening();
        children.forEach((child) => child.stop());
        children.clear();
        spawning.length = 0;
        streaming.clear();
        approvals.clear();
        steers.clear();
        stopped.clear();
        const running = turn;
        turn = undefined;
        running?.run.fail(error);
      }

      /** Follows a spawned agent's thread (once), its notifications held until its spawn call is known. */
      function adopt(codex: Server, child: string) {
        const known = children.get(child);
        if (known) return known;
        const early: Incoming[] = [];
        const entry: Child = { early, stop: () => {} };
        children.set(child, entry);
        entry.stop = codex.listen(child, (message) => (entry.parent ? handle(codex, message, entry.parent) : early.push(message)));
        return entry;
      }
      /** Puts a spawned agent's thread under its spawn call, with what it heard meanwhile. */
      function link(codex: Server, child: string, parent: string) {
        const entry = adopt(codex, child);
        if (entry.parent) return;
        entry.parent = parent;
        const waiting = spawning.indexOf(parent);
        if (waiting >= 0) spawning.splice(waiting, 1);
        if (entry.nickname) turn?.run.emit(subagentPart(parent, { description: entry.nickname }));
        entry.early.splice(0).forEach((message) => handle(codex, message, parent));
      }
      const parentOf = (child: string) => children.get(child)?.parent;

      /** A collab tool's item: a spawn is a call of its own, its agent's subagent; any item says how its agents stand. */
      function collab(codex: Server, item: Collab, done: boolean, emit: Emit) {
        if (item.tool === "spawnAgent") {
          if (!done) {
            emit({ type: "tool-call", toolCallId: item.id, ...nameTool("spawnAgent"), input: JSON.stringify({ prompt: item.prompt, model: item.model, reasoningEffort: item.reasoningEffort }), providerExecuted: true });
            emit(subagentPart(item.id, { status: "running", prompt: item.prompt ?? undefined, model: item.model ?? undefined }));
            if (!item.receiverThreadIds.length) spawning.push(item.id);
          } else {
            const failed = item.status === "failed";
            emit({ type: "tool-result", toolCallId: item.id, toolName: "spawnAgent", result: failed ? "The agent could not start" : { status: item.status, receiverThreadIds: item.receiverThreadIds }, isError: failed });
            if (failed) emit(subagentPart(item.id, { status: "failed", error: "The agent could not start" }));
          }
          item.receiverThreadIds.forEach((child) => link(codex, child, item.id));
        }
        for (const [child, state] of Object.entries(item.agentsStates)) {
          const parent = parentOf(child);
          if (!parent || !state || state.status === "pendingInit" || state.status === "running") continue;
          emit(subagentPart(parent, { status: agentStatus[state.status], ...(state.status === "completed" && state.message ? { result: state.message } : state.message ? { error: state.message } : {}) }));
        }
      }

      function handle(codex: Server, message: Incoming, parent?: string) {
        // Codex names a thread only when a client sets it (`thread/name/set`: its TUI's own title, a /rename), not by itself.
        if (message.method === "thread/name/updated") {
          if (message.params.threadName && !parent) events.title(message.params.threadName);
          return;
        }
        // Codex unloaded the thread: the next turn resumes it.
        if (message.method === "thread/closed") {
          if (!parent) lost(new Error("Codex closed the conversation. Retry resumes it."));
          return;
        }
        if (message.method === "thread/started") {
          const { id, agentNickname, agentRole } = message.params.thread;
          adopt(codex, id).nickname = agentNickname ?? agentRole ?? undefined;
          const waiting = spawning[0];
          if (waiting) link(codex, id, waiting);
          return;
        }
        const turnId = turnIdOf(message);
        // A turn stopped here, or one that is not the running turn: Codex's requests about it are refused.
        if (!parent && turnId && (stopped.has(turnId) || (turn?.id && turn.id !== turnId))) {
          if (message.method === "turn/completed") stopped.delete(turnId);
          if ("id" in message) codex.reject(message.id, "the turn was stopped");
          return;
        }
        if (!turn) return;
        const main = turn.run.emit;
        // A spawned agent's steps go under its spawn call; what is about its run goes as it is.
        const emit: Emit = parent ? (part) => main(nestUnder(part, parent)) : main;
        if (parent && child(message, parent)) return;
        const stream = (kind: "text" | "reasoning", id: string, delta: string) => {
          if (!streaming.has(id)) emit({ type: `${kind}-start`, id });
          streaming.add(id);
          emit({ type: `${kind}-delta`, id, delta });
        };
        switch (message.method) {
          case "item/agentMessage/delta":
            return stream("text", message.params.itemId, message.params.delta);
          // Codex's reasoning summary, as the official adapter streams it (raw reasoning is not shown).
          case "item/reasoning/summaryTextDelta":
            return stream("reasoning", message.params.itemId, message.params.delta);
          case "item/reasoning/summaryPartAdded":
            if (streaming.has(message.params.itemId)) stream("reasoning", message.params.itemId, "\n\n");
            return;
          case "item/started": {
            const { item } = message.params;
            const steer = item.type === "userMessage" && item.clientId;
            if (steer) (steers.get(steer)?.(), steers.delete(steer));
            if (item.type === "collabAgentToolCall") return collab(codex, item, false, emit);
            return started(item, emit);
          }
          case "item/completed": {
            const { item } = message.params;
            // A proposed plan (plan mode) is the agent's words, as its TUI shows it; its deltas are not final, so it comes whole.
            if (item.type === "agentMessage" || item.type === "reasoning" || item.type === "plan") {
              const kind = item.type === "reasoning" ? "reasoning" : "text";
              const text = item.type === "reasoning" ? item.summary.join("\n\n") : item.text;
              if (!streaming.has(item.id) && text) stream(kind, item.id, text);
              if (streaming.delete(item.id)) emit({ type: `${kind}-end`, id: item.id });
            } else if (item.type === "contextCompaction") {
              emit({ type: "compaction", trigger: compacting ? "manual" : "auto", summary: "" });
              compacting = false;
            } else if (item.type === "collabAgentToolCall") collab(codex, item, true, emit);
            else if (item.type === "subAgentActivity") activity(codex, item, emit);
            else completed(item, emit);
            return;
          }
          // Its to-do list (its `update_plan` tool), each update a call of its own, as Claude Code's TodoWrite.
          case "turn/plan/updated": {
            const { explanation, plan, turnId } = message.params;
            const toolCallId = `plan:${turnId}:${++turn.plans}`;
            emit({ type: "tool-call", toolCallId, ...nameTool("update_plan"), input: JSON.stringify({ explanation, plan }), providerExecuted: true });
            emit({ type: "tool-result", toolCallId, toolName: "update_plan", result: { plan }, isError: false });
            return;
          }
          case "thread/tokenUsage/updated": {
            // Each model call's usage (`last`), summed over the turn; a repeated update leaves `total` unchanged.
            const { total, last } = message.params.tokenUsage;
            if (total.totalTokens === turn.seen) return;
            turn.seen = total.totalTokens;
            turn.usage = turn.usage ? addUsage(turn.usage, last) : last;
            return;
          }
          case "error":
            if (!message.params.willRetry) emit({ type: "error", error: new Error(message.params.error.message) });
            return;
          case "turn/completed": {
            const { id, status, error } = message.params.turn;
            // A failed turn always says why, so the reply ends as an error.
            if (error || status === "failed") emit({ type: "error", error: new Error(error?.message || "The turn failed") });
            const unified = status === "completed" ? "stop" : status === "interrupted" ? "interrupted" : "error";
            const metadata: CodexFinishMetadata = { threadId: message.params.threadId, turnId: id };
            const { run, usage } = turn;
            turn = undefined;
            const finish = () => run.finish({ unified, raw: status }, usage && toUsage(usage), { codex: metadata });
            // A completed turn took in every steer Codex accepted: one it did not report joins the reply before its end.
            if (!steers.size || status !== "completed") return (steers.clear(), finish());
            steers.forEach((taken) => taken());
            steers.clear();
            setTimeout(finish);
            return;
          }
          case "item/commandExecution/requestApproval":
          case "item/fileChange/requestApproval": {
            const approvalId = String(message.id);
            approvals.set(approvalId, message.id);
            return emit({ type: "tool-approval-request", approvalId, toolCallId: message.params.itemId });
          }
        }
        if ("id" in message) codex.reject(message.id, `koi does not handle ${message.method} yet`);
      }

      /** A sub-agent's activity (Codex's newer multi-agent items): its start is a spawn call, its end its run's. */
      function activity(codex: Server, item: Item<"subAgentActivity">, emit: Emit) {
        if (item.kind === "started") {
          const input = { prompt: null, model: item.model, reasoningEffort: item.reasoningEffort, agentPath: item.agentPath };
          emit({ type: "tool-call", toolCallId: item.id, ...nameTool("spawnAgent"), input: JSON.stringify(input), providerExecuted: true });
          emit({ type: "tool-result", toolCallId: item.id, toolName: "spawnAgent", result: { status: "completed", receiverThreadIds: [item.agentThreadId] }, isError: false });
          emit(subagentPart(item.id, { status: "running", description: item.agentPath, model: item.model ?? undefined }));
          return link(codex, item.agentThreadId, item.id);
        }
        const parent = parentOf(item.agentThreadId);
        if (parent && item.kind !== "interacted") emit(subagentPart(parent, { status: item.kind === "completed" ? "done" : "stopped" }));
      }

      /**
       * What of a spawned agent's notification is about its run, not a step: its usage, its errors, its turn's end
       * (its run's, with its last words as its report). True when that was all; its items go on as the main thread's,
       * nested (and its own spawns nest under it in turn).
       */
      function child(message: Incoming, parent: string) {
        const emit = (change: Parameters<typeof subagentPart>[1]) => turn?.run.emit(subagentPart(parent, change));
        const entry = [...children.values()].find((each) => each.parent === parent);
        switch (message.method) {
          case "item/completed":
            if (message.params.item.type === "agentMessage" && entry) entry.said = message.params.item.text;
            return false;
          case "thread/tokenUsage/updated":
            emit({ usage: { totalTokens: message.params.tokenUsage.total.totalTokens } });
            return true;
          case "error":
            if (!message.params.willRetry) emit({ error: message.params.error.message });
            return true;
          case "turn/started":
            emit({ status: "running" });
            return true;
          case "turn/completed": {
            const { status, error } = message.params.turn;
            if (status !== "inProgress") emit({ status: status === "completed" ? "done" : status === "interrupted" ? "stopped" : "failed", result: entry?.said, error: error?.message });
            return true;
          }
          default:
            return false;
        }
      }

      async function promptTurn(options: HarnessV1PromptTurnOptions) {
        let { codex, threadId } = await thread(options.instructions);
        startTurn(options, options.model ?? model, notices.splice(0));
        const current: CodexTurn = { run: adapterTurn(options), plans: 0 };
        const input = toInput(promptContent(options.prompt));
        const begin = async () => {
          // Set before `turn/start` answers: the turn's first notifications may come first.
          turn = current;
          const response = await codex.request("turn/start", {
            threadId,
            input: await withSkills(codex, start.sessionWorkDir, input),
            model: options.model,
            approvalPolicy: presets[mode].approvalPolicy,
            approvalsReviewer: presets[mode].approvalsReviewer,
            sandboxPolicy: sandboxPolicy(presets[mode].sandbox),
            outputSchema: options.responseFormat?.type === "json" ? jsonOf(options.responseFormat.schema) : undefined,
          });
          return response.turn;
        };
        const started = await begin()
          .catch(async (error) => {
            if (!notLoaded(error)) throw error;
            // Codex unloaded the thread without telling: resumed, it takes the turn (nothing of it ran).
            turn = undefined;
            lost(error);
            ({ codex, threadId } = await thread(options.instructions));
            return begin();
          })
          .catch((error) => {
            if (turn === current) turn = undefined;
            throw error;
          });
        current.id = started.id;
        // Stopped, Codex is asked to interrupt the turn, and what it still sends of it is dropped.
        current.run.onStop(() => {
          if (turn === current) turn = undefined;
          stopped.add(started.id);
          codex.request("turn/interrupt", { threadId, turnId: started.id }).catch(() => {});
        });
        return {
          done: current.run.done,
          submitToolApproval: async ({ approvalId, approved, session }: { approvalId: string; approved: boolean; session?: boolean }) => {
            const id = approvals.get(approvalId);
            approvals.delete(approvalId);
            const decision: CommandExecutionApprovalDecision & FileChangeApprovalDecision = !approved ? "decline" : session ? "acceptForSession" : "accept";
            if (id !== undefined) codex.respond(id, { decision });
          },
          // Steering: adds the message to the running turn, which takes it in at its next step (its `userMessage` item).
          submitUserMessage: async (text: string) => {
            const clientUserMessageId = crypto.randomUUID();
            const taken = new Promise<void>((resolve) => steers.set(clientUserMessageId, resolve));
            await codex.request("turn/steer", { threadId, expectedTurnId: started.id, clientUserMessageId, input: toInput(text) }).catch((error) => {
              steers.delete(clientUserMessageId);
              throw error;
            });
            await taken;
          },
          submitToolResult: noHostTools,
        };
      }

      return {
        promptTurn,
        setPermissionMode(next) {
          mode = next;
        },
        state: () => ({ threadId }),
        close() {
          opened?.then(({ codex, threadId }) => codex.request("thread/unsubscribe", { threadId })).catch(() => {});
          lost(new Error("The session closed"));
        },
        async compact() {
          const { codex, threadId } = await thread();
          compacting = true;
          await codex.request("thread/compact/start", { threadId });
        },
      };
    },
    {
      builtinTools: codexTools,
      supportsBuiltinToolApprovals: true,
      lifecycleStateSchema,
      permissionModes: codexPermissionModes,
      health,
      async commands(sandbox, workDir) {
        const skills = await skillsIn(await server(sandbox), workDir);
        return skills.map((skill): SlashCommand => ({ name: skill.name, description: skill.interface?.shortDescription ?? skill.shortDescription ?? (skill.description || undefined), kind: "skill" }));
      },
      async models(sandbox) {
        const codex = await server(sandbox);
        const models = [];
        let cursor: string | null = null;
        do {
          const page: ModelListResponse = await codex.request("model/list", { cursor });
          models.push(...page.data);
          cursor = page.nextCursor;
        } while (cursor);
        return models.filter((model) => !model.hidden).map((model) => ({ id: model.model, label: model.displayName, description: model.description, isDefault: model.isDefault }));
      },
    },
  );

/** A prompt as Codex's input: its file mentions written as Codex's composer writes them (`codexMentions`). */
function toInput(content: ReturnType<typeof promptContent>): UserInput[] {
  if (typeof content === "string") return [{ type: "text", text: codexMentions(content), text_elements: [] }];
  return content.map((part) => (part.type === "text" ? { type: "text", text: codexMentions(part.text), text_elements: [] } : { type: "image", url: `data:${part.mediaType};base64,${part.data}` }));
}

/** The enabled skills Codex finds for `cwd` (its own, the user's, the repository's, plugins'). */
async function skillsIn(codex: Server, cwd: string | undefined): Promise<SkillMetadata[]> {
  const { data } = await codex.request("skills/list", { cwds: cwd ? [cwd] : [] });
  return data.flatMap((entry) => entry.skills).filter((skill) => skill.enabled);
}

/**
 * A prompt naming skills, as Codex's TUI sends one: a skill picked after `/` (the composer's menu) or typed as `$name`
 * reads `$name` in the text, and goes with a `skill` input that points Codex at it.
 */
async function withSkills(codex: Server, cwd: string | undefined, input: UserInput[]): Promise<UserInput[]> {
  const [first, ...rest] = input;
  if (first?.type !== "text" || !/(^\/|\$)[\w.:-]/.test(first.text)) return input;
  const skills = await skillsIn(codex, cwd).catch(() => []);
  const named = (name: string) => skills.find((skill) => skill.name === name);
  const leading = /^\/([\w.:-]+)/.exec(first.text);
  const text = leading && named(leading[1]) ? `$${first.text.slice(1)}` : first.text;
  const used = [...new Set([...text.matchAll(/\$([\w.:-]+)/g)].map((match) => match[1]))].flatMap((name) => named(name) ?? []);
  return [{ ...first, text }, ...rest, ...used.map((skill): UserInput => ({ type: "skill", name: skill.name, path: skill.path }))];
}

/** How a spawned agent stands, as a run's status (it is still running in `pendingInit` and `running`). */
const agentStatus = { pendingInit: "running", running: "running", completed: "done", errored: "failed", notFound: "failed", interrupted: "stopped", shutdown: "stopped" } as const satisfies Record<CollabAgentStatus, string>;

const addUsage = (a: TokenUsageBreakdown, b: TokenUsageBreakdown): TokenUsageBreakdown => ({
  totalTokens: a.totalTokens + b.totalTokens,
  inputTokens: a.inputTokens + b.inputTokens,
  cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens,
  cacheWriteInputTokens: a.cacheWriteInputTokens + b.cacheWriteInputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  reasoningOutputTokens: a.reasoningOutputTokens + b.reasoningOutputTokens,
});

/** Codex counts cached input inside `inputTokens`, and reasoning inside `outputTokens`. */
const toUsage = (u: TokenUsageBreakdown): LanguageModelV4Usage => ({
  inputTokens: { total: u.inputTokens, noCache: Math.max(0, u.inputTokens - u.cachedInputTokens - u.cacheWriteInputTokens), cacheRead: u.cachedInputTokens, cacheWrite: u.cacheWriteInputTokens },
  outputTokens: { total: u.outputTokens, text: u.outputTokens - u.reasoningOutputTokens, reasoning: u.reasoningOutputTokens },
});

/** A thread item that is a tool call, named as the harness declares it; MCP tools as `mcp__<server>__<tool>`, as Claude Code names them. */
function asTool(item: ThreadItem) {
  switch (item.type) {
    case "commandExecution": return { ...nameTool("shell"), input: { command: item.command, cwd: item.cwd, commandActions: item.commandActions } };
    case "fileChange": return { ...nameTool("fileChange"), input: { changes: item.changes } };
    case "webSearch": return { ...nameTool("web_search"), input: { query: item.query, action: item.action } };
    case "mcpToolCall": return { ...nameTool(`mcp__${item.server}__${item.tool}`), input: item.arguments };
    case "dynamicToolCall": return { ...nameTool(item.tool), input: item.arguments };
  }
}

function started(item: ThreadItem, emit: Emit) {
  const tool = asTool(item);
  if (tool) emit({ type: "tool-call", toolCallId: item.id, toolName: tool.toolName, nativeName: tool.nativeName, dynamic: tool.dynamic, input: JSON.stringify(tool.input), providerExecuted: true });
}

function completed(item: ThreadItem, emit: Emit) {
  const tool = asTool(item);
  if (!tool) return;
  const { result, isError } = toolResult(item);
  emit({ type: "tool-result", toolCallId: item.id, toolName: tool.toolName, result, isError, dynamic: tool.dynamic });
  if (item.type === "fileChange" && !isError)
    for (const { kind, path } of item.changes) emit({ type: "file-change", event: kind.type === "add" ? "create" : kind.type === "delete" ? "delete" : "modify", path });
}

/**
 * A tool item's result, as the harness reports it. A command ran whatever its exit code: a failed one's result is
 * its output, exit code and status, as a successful one's, and only a declined one is an error (as Claude Code's
 * Bash reports a non-zero exit). An error's result is a short message, never the item.
 */
export function toolResult(item: ThreadItem): { result: NonNullable<JSONValue>; isError: boolean } {
  const ok = (result: JsonValue) => ({ result: result ?? "", isError: false });
  const error = (message: string) => ({ result: message, isError: true });
  switch (item.type) {
    case "commandExecution":
      return item.status === "declined" ? error("Declined") : ok({ output: item.aggregatedOutput, exitCode: item.exitCode, status: item.status });
    case "fileChange":
      return item.status === "declined" ? error("Declined") : item.status === "failed" ? error("The patch did not apply") : ok({ status: item.status });
    case "webSearch":
      return ok({ action: item.action, results: item.results });
    // An MCP tool's content blocks, as the model reads them (else its structured content).
    case "mcpToolCall":
      if (item.status === "failed" || item.error) return error(item.error?.message || "The tool failed");
      return ok(item.result?.content.length ? item.result.content : (item.result?.structuredContent ?? ""));
    case "dynamicToolCall": {
      const text = (item.contentItems ?? []).flatMap((content) => (content.type === "inputText" ? [content.text] : [])).join("\n");
      return item.status === "failed" || item.success === false ? error(text || "The tool failed") : ok(text);
    }
    default:
      return ok("");
  }
}

/** The app-server's `initialize` user agent and `account/read`: nothing billed. */
async function health(sandbox: SandboxSession): Promise<Health> {
  let codex: Server;
  try {
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out")), 10_000));
    codex = await Promise.race([server(sandbox), timeout]);
  } catch {
    return { installed: false, message: "Install Codex: npm install -g @openai/codex" };
  }
  const version = codex.userAgent.match(/\/([\w.+-]+)/)?.[1];
  const { account, requiresOpenaiAuth } = await codex.request("account/read", {});
  const signedIn = account !== null || !requiresOpenaiAuth;
  return { installed: true, version, signedIn, message: signedIn ? "Ready" : "Sign in: run `codex login` in a terminal" };
}
