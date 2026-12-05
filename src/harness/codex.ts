// Codex as an AI SDK harness, on `codex app-server`: one server per sandbox
// runs every Codex session in it (any workspace), over JSON-RPC on stdio.
// Settings are the server's own `ThreadStartParams`. Its types are generated
// from the installed CLI by `bun install` (codex-protocol/).
import type { HarnessV1PromptTurnOptions } from "@ai-sdk/harness";
import type { JSONValue, LanguageModelV4Usage } from "@ai-sdk/provider";
import type { Experimental_SandboxSession as SandboxSession } from "@ai-sdk/provider-utils";
import type { ToolSet } from "ai";
import { Lock, PenLine, ShieldCheck, ShieldOff } from "nsh-icon-lucide";
import { z } from "zod";
import type { ClientRequest, InitializeResponse, ServerNotification, ServerRequest, WebSearchItem } from "./codex-protocol";
import type { JsonValue } from "./codex-protocol/serde_json/JsonValue";
import type {
  ApprovalsReviewer, AskForApproval, CommandExecutionApprovalDecision, FileChangeApprovalDecision, GetAccountResponse, ModelListResponse, SandboxMode, SandboxPolicy,
  ThreadItem, ThreadResumeResponse, ThreadStartParams, ThreadStartResponse, TokenUsageBreakdown, TurnPlanUpdatedNotification, TurnStartResponse, TurnSteerResponse, UserInput,
} from "./codex-protocol/v2";
import { defineHarness, type Emit, finishTurn, type Health, noHostTools, type PermissionMode, promptContent, startTurn } from "./define";
import { lines } from "./sandbox";
import { common, native, toolNamer } from "./tools";

type Method = ClientRequest["method"];
type Params<M extends Method> = Extract<ClientRequest, { method: M }>["params"];
type Incoming = ServerNotification | ServerRequest;
type Reply = { id: number; result?: unknown; error?: { message: string } };

/** One `codex app-server` per sandbox, shared by every Codex session in it. */
const servers = new WeakMap<SandboxSession, ReturnType<typeof connect>>();

async function connect(sandbox: SandboxSession) {
  const child = await sandbox.spawn({ command: "codex app-server", stdin: true });
  const stdin = child.stdin.getWriter();
  const write = (message: object) => stdin.write(new TextEncoder().encode(`${JSON.stringify(message)}\n`));
  const pending = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();
  const threads = new Map<string, (message: Incoming) => void>();
  let next = 0;

  /** `R`: the method's response type (the protocol has no map from method to response). */
  const request = <M extends Method, R = unknown>(method: M, params: Params<M>) =>
    new Promise<R>((resolve, reject) => {
      const id = next++;
      pending.set(id, { resolve: (result) => resolve(result as R), reject });
      write({ id, method, params });
    });

  (async () => {
    for await (const line of lines(child.stdout)) {
      const message: Incoming | Reply = JSON.parse(line);
      if ("method" in message) {
        const threadId = message.params && "threadId" in message.params ? message.params.threadId : null;
        if (threadId) threads.get(threadId)?.(message);
        continue;
      }
      const reply = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reply?.reject(new Error(message.error.message));
      else reply?.resolve(message.result);
    }
    servers.delete(sandbox);
    for (const { reject } of pending.values()) reject(new Error("codex app-server exited"));
  })();

  const initialized = await request<"initialize", InitializeResponse>("initialize", { clientInfo: { name: "koi", title: "Koi", version: "0.1.0" }, capabilities: null });
  write({ method: "initialized" });
  return {
    /** The server's `codex_cli_rs/<version> (...)` user agent. */
    userAgent: initialized.userAgent,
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

function server(sandbox: SandboxSession) {
  let running = servers.get(sandbox);
  if (!running) servers.set(sandbox, (running = connect(sandbox)));
  return running;
}

/** Codex's own approval presets (its `/approvals` menu), plus its auto-reviewer; sent on every `turn/start`. */
type Preset = { approvalPolicy: AskForApproval; sandbox: SandboxMode; approvalsReviewer: ApprovalsReviewer };
const presets = {
  "read-only": { approvalPolicy: "on-request", sandbox: "read-only", approvalsReviewer: "user" },
  auto: { approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "user" },
  "auto-review": { approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "auto_review" },
  "full-access": { approvalPolicy: "never", sandbox: "danger-full-access", approvalsReviewer: "user" },
} as const satisfies Record<string, Preset>;
type CodexMode = keyof typeof presets;
export const codexPermissionModes = [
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

/** Codex's tools as the UI sees them, typed by its generated protocol: common names (and native names) as the official adapter gives them. */
export const codexTools = {
  bash: common<Pick<Command, "command"> & Partial<Pick<Command, "cwd" | "commandActions">>, { output: Command["aggregatedOutput"] } & Pick<Command, "exitCode" | "status">>()("bash", "shell", "bash"),
  webSearch: common<Pick<WebSearchItem, "query"> & Partial<Pick<WebSearchItem, "action">>, Pick<WebSearchItem, "action" | "results">>()("webSearch", "web_search", "readonly"),
  fileChange: native<Pick<FileChange, "changes">, Pick<FileChange, "status">>(),
  update_plan: native<Pick<TurnPlanUpdatedNotification, "explanation" | "plan">, Pick<TurnPlanUpdatedNotification, "plan">>(),
} as const satisfies ToolSet;
const nameTool = toolNamer(codexTools);

const lifecycleStateSchema = z.object({ threadId: z.string().optional() });

/** The `harnessMetadata.codex` of a turn's `finish`. */
export type CodexFinishMetadata = { threadId: string; turnId: string };

export const createCodex = (settings: Omit<ThreadStartParams, "cwd"> = {}) =>
  defineHarness(
    "codex",
    (start, resumed, events) => {
      let threadId = resumed?.threadId;
      let model = settings.model ?? undefined;
      let opened: Promise<{ codex: Server; threadId: string }> | undefined;
      let turn: { emit: Emit; finished: () => void; usage?: TokenUsageBreakdown; seen?: number; plans?: number } | undefined;
      let stopListening = () => {};
      let compacting = false;
      const streaming = new Set<string>(); // text and reasoning items mid-stream
      const approvals = new Map<string, ServerRequest["id"]>();
      /** Steers Codex accepted and has not reported taking in, by their `clientUserMessageId`. */
      const steers = new Map<string, () => void>();
      let mode: CodexMode = start.permissionMode ? specModes[start.permissionMode] : "auto";

      /** The session's thread: resumed (`thread/resume`) if it has one, else started. */
      function thread(instructions?: string) {
        return (opened ??= (async () => {
          const codex = await server(start.sandboxSession);
          const params = { ...presets[mode], ...settings, cwd: start.sessionWorkDir, developerInstructions: settings.developerInstructions ?? instructions };
          const response = await (threadId
            ? codex.request<"thread/resume", ThreadResumeResponse>("thread/resume", { ...params, threadId })
            : codex.request<"thread/start", ThreadStartResponse>("thread/start", params));
          threadId = response.thread.id;
          model = response.model;
          if (response.thread.name) events.title(response.thread.name);
          stopListening = codex.listen(threadId, (message) => handle(codex, message));
          return { codex, threadId };
        })().catch((error) => {
          opened = undefined;
          throw error;
        }));
      }

      function handle(codex: Server, message: Incoming) {
        // Codex names a thread only when a client sets it (`thread/name/set`: its TUI's own title, a /rename), not by itself.
        if (message.method === "thread/name/updated") {
          if (message.params.threadName) events.title(message.params.threadName);
          return;
        }
        if (!turn) return;
        const emit = turn.emit;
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
            } else completed(item, emit);
            return;
          }
          // Its to-do list (its `update_plan` tool), each update a call of its own, as Claude Code's TodoWrite.
          case "turn/plan/updated": {
            const { explanation, plan, turnId } = message.params;
            const toolCallId = `plan:${turnId}:${(turn.plans = (turn.plans ?? 0) + 1)}`;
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
            if (error) emit({ type: "error", error: new Error(error.message) });
            const unified = status === "completed" ? "stop" : status === "interrupted" ? "interrupted" : "error";
            const metadata: CodexFinishMetadata = { threadId: message.params.threadId, turnId: id };
            const { finished, usage } = turn;
            turn = undefined;
            const finish = () => (finishTurn(emit, { unified, raw: status }, usage && toUsage(usage), { codex: metadata }), finished());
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

      async function promptTurn(options: HarnessV1PromptTurnOptions) {
        const { codex, threadId } = await thread(options.instructions);
        startTurn(options, options.model ?? model);
        // Set before `turn/start` answers: the turn's first notifications may come first.
        const done = new Promise<void>((finished) => (turn = { emit: options.emit, finished }));
        const { turn: started } = await codex.request<"turn/start", TurnStartResponse>("turn/start", {
          threadId,
          input: toInput(promptContent(options.prompt)),
          model: options.model,
          approvalPolicy: presets[mode].approvalPolicy,
          approvalsReviewer: presets[mode].approvalsReviewer,
          sandboxPolicy: sandboxPolicy(presets[mode].sandbox),
          // A JSON schema is JSON.
          outputSchema: options.responseFormat?.type === "json" ? (options.responseFormat.schema as JsonValue | undefined) : undefined,
        });
        options.abortSignal?.addEventListener("abort", () => codex.request("turn/interrupt", { threadId, turnId: started.id }), { once: true });
        return {
          done,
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
            await codex.request<"turn/steer", TurnSteerResponse>("turn/steer", { threadId, expectedTurnId: started.id, clientUserMessageId, input: toInput(text) }).catch((error) => {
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
          stopListening();
          opened?.then(({ codex, threadId }) => codex.request("thread/unsubscribe", { threadId }));
          opened = undefined;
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
      async models(sandbox) {
        const codex = await server(sandbox);
        const models = [];
        let cursor: string | null = null;
        do {
          const page: ModelListResponse = await codex.request<"model/list", ModelListResponse>("model/list", { cursor });
          models.push(...page.data);
          cursor = page.nextCursor;
        } while (cursor);
        return models.filter((model) => !model.hidden).map((model) => ({ id: model.model, label: model.displayName, description: model.description, isDefault: model.isDefault }));
      },
    },
  );

function toInput(content: ReturnType<typeof promptContent>): UserInput[] {
  if (typeof content === "string") return [{ type: "text", text: content, text_elements: [] }];
  return content.map((part) => (part.type === "text" ? { type: "text", text: part.text, text_elements: [] } : { type: "image", url: `data:${part.mediaType};base64,${part.data}` }));
}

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
  const { account, requiresOpenaiAuth } = await codex.request<"account/read", GetAccountResponse>("account/read", {});
  const signedIn = account !== null || !requiresOpenaiAuth;
  return { installed: true, version, signedIn, message: signedIn ? "Ready" : "Sign in: run `codex login` in a terminal" };
}
