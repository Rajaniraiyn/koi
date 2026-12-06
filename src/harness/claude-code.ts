// Claude Code as an AI SDK harness, on the Agent SDK's own `query()` driving
// the user's `claude` CLI inside any AI SDK sandbox. Settings are the Agent
// SDK's `Options`; `routes` says where each one goes. A subagent's messages
// (`parent_tool_use_id`) are steps under its Agent call, and its task_* news
// its run's (`subagents`).
import { HarnessCapabilityUnsupportedError, type HarnessV1Prompt, type HarnessV1PromptTurnOptions, type HarnessV1StreamPart } from "@ai-sdk/harness";
import type { JSONValue, LanguageModelV4FinishReason, LanguageModelV4Usage } from "@ai-sdk/provider";
import type { Experimental_SandboxSession as SandboxSession } from "@ai-sdk/provider-utils";
import type { Options, PermissionMode as ClaudePermissionMode, PermissionResult, PermissionUpdate } from "@anthropic-ai/claude-agent-sdk";
import {
  type BrowserQueryOptions,
  type CanUseTool,
  query,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk/browser";
import type * as Tools from "@anthropic-ai/claude-agent-sdk/sdk-tools";
import type { ToolSet } from "ai";
import { Ban, ListChecks, Lock, PenLine, ShieldCheck, ShieldOff } from "nsh-icon-lucide";
import { z } from "zod";
import { defineHarness, type Emit, finishTurn, type Health, nestUnder, noHostTools, type PermissionMode, promptContent, type SlashCommand, startTurn, subagentPart, unsupportedSetting } from "./define";
import { common, native, toolNamer } from "./tools";
import { sandboxSocketUrl } from "./socket";

type Route<K extends keyof Options> =
  | `--${string}` // a CLI flag: `true` alone, arrays joined by commas, objects as JSON
  | ((value: NonNullable<Options[K]>) => string[]) // the CLI flags it needs
  | (K extends keyof BrowserQueryOptions ? "query" : never) // passed to `query()` as is
  | "adapter" // read below
  | null; // a Node SDK setting a sandboxed CLI cannot take: an `unsupported-setting` warning

/** Where each Agent SDK option goes. Exhaustive: an option a new SDK adds fails `bun check` until it is placed. */
const routes = {
  model: "--model",
  fallbackModel: "--fallback-model",
  effort: "--effort",
  agent: "--agent",
  agents: "--agents",
  betas: "--betas",
  maxTurns: "--max-turns",
  maxBudgetUsd: "--max-budget-usd",
  maxThinkingTokens: "--max-thinking-tokens",
  taskBudget: ({ total }) => ["--task-budget", String(total)],
  thinking: (thinking) => [
    ...(thinking.type === "enabled" && thinking.budgetTokens !== undefined
      ? ["--max-thinking-tokens", String(thinking.budgetTokens)]
      : [`--thinking=${thinking.type === "disabled" ? "disabled" : "adaptive"}`]),
    ...(thinking.type !== "disabled" && "display" in thinking && thinking.display ? ["--thinking-display", thinking.display] : []),
  ],
  systemPrompt: (prompt) =>
    typeof prompt === "string" || Array.isArray(prompt) ? ["--system-prompt", [prompt].flat().join("\n")]
    : prompt.type === "custom" ? ["--system-prompt", [prompt.prompt].flat().join("\n")]
    : [...(prompt.append ? ["--append-system-prompt", prompt.append] : []), ...(prompt.excludeDynamicSections ? ["--exclude-dynamic-system-prompt-sections"] : [])],
  tools: (tools) => ["--tools", Array.isArray(tools) ? tools.join(",") : "default"],
  allowedTools: "--allowedTools",
  disallowedTools: "--disallowedTools",
  mcpServers: (servers) => {
    const external = Object.fromEntries(Object.entries(servers).filter(([, server]) => server.type !== "sdk"));
    return Object.keys(external).length ? ["--mcp-config", JSON.stringify({ mcpServers: external })] : [];
  },
  strictMcpConfig: "--strict-mcp-config",
  plugins: (plugins) => plugins.flatMap((plugin) => ("path" in plugin ? ["--plugin-dir", plugin.path] : [])),
  settings: "--settings",
  sandbox: (sandbox) => ["--settings", JSON.stringify({ sandbox })],
  managedSettings: "--managed-settings",
  settingSources: "--setting-sources",
  additionalDirectories: (dirs) => dirs.flatMap((dir) => ["--add-dir", dir]),
  projectConfigRoot: "--project-config-root",
  permissionMode: "--permission-mode",
  allowDangerouslySkipPermissions: "--allow-dangerously-skip-permissions",
  permissionPromptToolName: "--permission-prompt-tool",
  permissionPrompts: "--permission-prompts",
  resume: "--resume",
  continue: "--continue",
  forkSession: "--fork-session",
  sessionId: "--session-id",
  resumeSessionAt: "--resume-session-at",
  resumeDropsTurn: "--resume-drops-turn",
  persistSession: (persist) => (persist ? [] : ["--no-session-persistence"]),
  includeHookEvents: "--include-hook-events",
  forwardSubagentText: "--forward-subagent-text",
  title: "--name",
  debug: "--debug",
  debugFile: "--debug-file",
  extraArgs: (extra) => Object.entries(extra).flatMap(([flag, value]) => (value === null ? [`--${flag}`] : [`--${flag}`, value])),
  abortController: "query",
  canUseTool: "query",
  hooks: "query",
  onElicitation: "query",
  onUserDialog: "query",
  supportedDialogKinds: "query",
  promptSuggestions: "query",
  cwd: "adapter",
  stderr: "adapter",
  outputFormat: "adapter",
  pathToClaudeCodeExecutable: "adapter",
  includePartialMessages: "adapter",
  env: null,
  executable: null,
  executableArgs: null,
  spawnClaudeCodeProcess: null,
  sessionStore: null,
  sessionStoreFlush: null,
  loadTimeoutMs: null,
  toolAliases: null,
  toolConfig: null,
  enableFileCheckpointing: null,
  perTaskStopAffordance: null,
  verbatimPrompts: null,
  planModeInstructions: null,
  agentProgressSummaries: null,
  mcpServersDelivery: null,
  pluginDelivery: null,
  skills: null,
} satisfies { [K in keyof Options]-?: Route<K> };

function route(options: Options) {
  // `--replay-user-messages`: the CLI echoes each message it takes into the conversation, a steer once it folds it in.
  const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--replay-user-messages"];
  const forQuery: Record<string, unknown> = {};
  const warnings = [];
  if (options.canUseTool) args.push("--permission-prompt-tool", "stdio");
  for (const [key, value] of Object.entries(options) as [keyof Options, unknown][]) {
    const to = routes[key] as `--${string}` | "query" | "adapter" | null | ((value: unknown) => string[]);
    if (value === undefined || to === "adapter") continue;
    if (to === null) warnings.push(unsupportedSetting(key, "a sandboxed claude CLI cannot take this Node SDK setting"));
    else if (to === "query") forQuery[key] = value;
    else if (typeof to === "function") args.push(...to(value));
    else if (value === true) args.push(to);
    else if (value !== false) args.push(to, Array.isArray(value) ? value.join(",") : typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  return { args, forQuery, warnings };
}

/** Claude Code's own permission modes, described as the Agent SDK documents them. */
export const claudePermissionModes = [
  { id: "default", label: "Default", description: "Standard behavior: prompts for dangerous operations.", icon: Lock, isDefault: true },
  { id: "acceptEdits", label: "Accept edits", description: "Auto-accepts file edits.", icon: PenLine },
  { id: "plan", label: "Plan", description: "Planning mode: no tools run.", icon: ListChecks },
  { id: "auto", label: "Auto", description: "A model classifier approves or denies each call, prompting when it cannot decide.", icon: ShieldCheck },
  { id: "dontAsk", label: "Don't ask", description: "Never prompts: denies what is not pre-approved.", icon: Ban },
  { id: "bypassPermissions", label: "Bypass permissions", description: "Bypasses all permission checks.", icon: ShieldOff, dangerous: true },
] as const satisfies readonly PermissionMode<ClaudePermissionMode>[];
/** The AI SDK's start option, for hosts that set only that. */
const specModes = { "allow-all": "bypassPermissions", "allow-edits": "acceptEdits", "allow-reads": "default" } as const satisfies Record<string, ClaudePermissionMode>;

/** Allows like calls for the rest of the session: Claude's own suggestions kept to the session, or a rule for the tool. */
export function allowForSession(toolName: string, suggestions: PermissionUpdate[] | undefined): PermissionUpdate[] {
  const updates = (suggestions ?? []).map((suggestion): PermissionUpdate => ({ ...suggestion, destination: "session" }));
  return updates.length ? updates : [{ type: "addRules", rules: [{ toolName }], behavior: "allow", destination: "session" }];
}

/** Bash's result: with the exit code of a command that exited non-zero, which the CLI reports only in its error's text. */
type BashOutput = Tools.BashOutput & { exitCode?: number };

/** Claude Code's tools as the UI sees them, typed by the Agent SDK's own tool types: common names where the AI SDK has one. */
export const claudeCodeTools = {
  bash: common<Tools.BashInput, BashOutput>()("bash", "Bash", "bash"),
  read: common<Tools.FileReadInput, Tools.FileReadOutput>()("read", "Read", "readonly"),
  write: common<Tools.FileWriteInput, Tools.FileWriteOutput>()("write", "Write", "edit"),
  edit: common<Tools.FileEditInput, Tools.FileEditOutput>()("edit", "Edit", "edit"),
  grep: common<Tools.GrepInput, Tools.GrepOutput>()("grep", "Grep", "readonly"),
  glob: common<Tools.GlobInput, Tools.GlobOutput>()("glob", "Glob", "readonly"),
  webSearch: common<Tools.WebSearchInput, Tools.WebSearchOutput>()("webSearch", "WebSearch", "readonly"),
  WebFetch: native<Tools.WebFetchInput, Tools.WebFetchOutput>(),
  TodoWrite: native<Tools.TodoWriteInput, Tools.TodoWriteOutput>(),
  Agent: native<Tools.AgentInput, Tools.AgentOutput>(),
  AskUserQuestion: native<Tools.AskUserQuestionInput, Tools.AskUserQuestionOutput>(),
} as const satisfies ToolSet;
const nameTool = toolNamer(claudeCodeTools);

/** What resuming a session needs: the conversation to `--resume`, under the official adapter's key. */
const lifecycleStateSchema = z.object({ claudeSessionId: z.string().optional() });

/** The `harnessMetadata["claude-code"]` of a turn's `finish`. */
export type ClaudeCodeFinishMetadata = { sessionId: string; costUsd: number; durationMs: number; numTurns: number };

export const createClaudeCode = (settings: Options = {}) =>
  defineHarness(
    "claude-code",
    (start, resumed, events) => {
      let sessionId = resumed?.claudeSessionId;
      let model = settings.model;
      let session: Query | undefined;
      let mode: ClaudePermissionMode = settings.permissionMode ?? (start.permissionMode ? specModes[start.permissionMode] : "default");
      let turn: { emit: Emit; finished: () => void } | undefined;
      let warnings: ReturnType<typeof route>["warnings"] = [];
      const inbox: SDKUserMessage[] = [];
      let wake = () => {};
      const approvals = new Map<string, (answer: { approved: boolean; reason?: string; session?: boolean }) => void>();
      const toolNames = new Map<string, string>(); // native names by tool call id
      const subagents = subagentSteps((part) => turn?.emit(part), toolNames);
      const blocks = new Map<number, { kind: "text" | "reasoning" | "tool"; id: string }>();
      let messageId = "";

      /** Steers sent and not folded in yet, by uuid: their echo resolves them. */
      const steers = new Map<string, () => void>();
      const send = (content: SDKUserMessage["message"]["content"], uuid?: SDKUserMessage["uuid"]) => {
        inbox.push({ type: "user", message: { role: "user", content }, parent_tool_use_id: null, uuid });
        wake();
      };
      async function* prompts() {
        while (true) {
          for (let next; (next = inbox.shift()); ) yield next;
          await new Promise<void>((resolve) => (wake = resolve));
        }
      }

      // Asks the host, through the turn's stream, before Claude runs a tool.
      const askHost: CanUseTool = (tool, input, { toolUseID, suggestions, agentID }) =>
        new Promise((resolve) => {
          approvals.set(toolUseID, ({ approved, reason, session }) =>
            resolve(
              !approved ? { behavior: "deny", message: reason ?? "Denied by the user." }
              : session ? { behavior: "allow", updatedInput: input, updatedPermissions: allowForSession(tool, suggestions), decisionClassification: "user_permanent" }
              : ({ behavior: "allow", updatedInput: input, decisionClassification: "user_temporary" } satisfies PermissionResult),
            ),
          );
          // A subagent's call may ask before its message comes: its part comes first, for the approval to stand on.
          subagents.asking(tool, input, toolUseID, agentID);
          turn?.emit({ type: "tool-approval-request", approvalId: toolUseID, toolCallId: toolUseID });
        });

      function open(first: HarnessV1PromptTurnOptions) {
        const options: Options = { ...settings, cwd: settings.cwd ?? start.sessionWorkDir, model, resume: sessionId ?? settings.resume };
        if (first.instructions && !options.systemPrompt) options.systemPrompt = { type: "preset", preset: "claude_code", append: first.instructions };
        options.permissionMode = mode;
        // Lets the session switch to Full access later; it grants nothing by itself.
        options.allowDangerouslySkipPermissions ??= true;
        options.canUseTool ??= askHost;
        // A subagent's words and thoughts too, not only its calls: its panel shows its whole transcript.
        options.forwardSubagentText ??= true;
        const { args, forQuery, warnings: unsupported } = route(options);
        warnings = unsupported;
        const sdkServers = Object.entries(options.mcpServers ?? {}).filter(([, server]) => server.type === "sdk");
        const command = [options.pathToClaudeCodeExecutable ?? "claude", ...args];
        session = query({
          ...forQuery,
          prompt: prompts(),
          mcpServers: Object.fromEntries(sdkServers),
          jsonSchema: options.outputFormat?.type === "json_schema" ? options.outputFormat.schema : undefined,
          websocket: { url: sandboxSocketUrl(start.sandboxSession, command, options.cwd, options.stderr) },
        } as BrowserQueryOptions);
        listen(session);
      }

      async function listen(current: Query) {
        try {
          for await (const message of current) handle(message);
        } catch (error) {
          turn?.emit({ type: "error", error });
        }
        end({ unified: "error", raw: "session-ended" });
        session = undefined;
      }

      function end(finishReason: LanguageModelV4FinishReason, usage?: LanguageModelV4Usage, metadata?: ClaudeCodeFinishMetadata) {
        if (!turn) return;
        finishTurn(turn.emit, finishReason, usage, metadata && { "claude-code": metadata });
        turn.finished();
        turn = undefined;
      }

      function handle(message: SDKMessage | SessionTitleChanged) {
        if (message.type === "system" && message.subtype === "session_title_changed") return events.title(message.title);
        if (subagents.message(message)) return;
        const emit: Emit = (part) => turn?.emit(part);
        if (message.type === "system" && message.subtype === "init") {
          sessionId = message.session_id;
          model = message.model;
        } else if (message.type === "system" && message.subtype === "compact_boundary") {
          const { trigger, pre_tokens, post_tokens } = message.compact_metadata;
          emit({ type: "compaction", trigger, summary: "", tokensBefore: pre_tokens, tokensAfter: post_tokens });
        } else if (message.type === "stream_event") {
          const event = message.event;
          if (event.type === "message_start") messageId = event.message.id;
          else if (event.type === "content_block_start") {
            const block = event.content_block;
            if (block.type === "tool_use") {
              blocks.set(event.index, { kind: "tool", id: block.id });
              const { toolName, dynamic } = nameTool(block.name);
              emit({ type: "tool-input-start", id: block.id, toolName, providerExecuted: true, dynamic });
            } else if (block.type === "text" || block.type === "thinking") {
              const kind = block.type === "text" ? "text" : "reasoning";
              const id = `${messageId}:${event.index}`;
              blocks.set(event.index, { kind, id });
              emit({ type: `${kind}-start`, id });
            }
          } else if (event.type === "content_block_delta") {
            const id = blocks.get(event.index)?.id;
            const delta = event.delta;
            if (!id) return;
            if (delta.type === "text_delta") emit({ type: "text-delta", id, delta: delta.text });
            else if (delta.type === "thinking_delta") emit({ type: "reasoning-delta", id, delta: delta.thinking });
            else if (delta.type === "input_json_delta") emit({ type: "tool-input-delta", id, delta: delta.partial_json });
          } else if (event.type === "content_block_stop") {
            const block = blocks.get(event.index);
            blocks.delete(event.index);
            if (block) emit({ type: block.kind === "tool" ? "tool-input-end" : `${block.kind}-end`, id: block.id });
          }
        } else if (message.type === "user" && "isReplay" in message) {
          steers.get(message.uuid)?.();
          steers.delete(message.uuid);
        } else if (message.type === "assistant") {
          for (const block of message.message.content) {
            if (block.type !== "tool_use") continue;
            toolNames.set(block.id, block.name);
            emit({ type: "tool-call", toolCallId: block.id, ...nameTool(block.name), input: JSON.stringify(block.input), providerExecuted: true });
            subagents.started(block.id, block.name, block.input);
          }
        } else if (message.type === "user") {
          for (const part of toolResults(message, toolNames)) (emit(part), subagents.returned(part));
        } else if (message.type === "result") {
          // A steer sent too late for this turn starts the CLI's next one: its reply goes on in this turn.
          if (steers.size) return;
          if (message.subtype !== "success") emit({ type: "error", error: new Error(message.errors.join("\n") || message.subtype) });
          const { input_tokens, output_tokens, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite } = message.usage;
          end(
            { unified: message.subtype === "success" ? "stop" : message.subtype === "error_max_turns" ? "length" : "error", raw: message.subtype },
            {
              inputTokens: { total: input_tokens + (cacheRead ?? 0) + (cacheWrite ?? 0), noCache: input_tokens, cacheRead: cacheRead ?? undefined, cacheWrite: cacheWrite ?? undefined },
              outputTokens: { total: output_tokens, text: undefined, reasoning: undefined },
            },
            { sessionId: message.session_id, costUsd: message.total_cost_usd, durationMs: message.duration_ms, numTurns: message.num_turns },
          );
        }
      }

      async function promptTurn(options: HarnessV1PromptTurnOptions) {
        const done = new Promise<void>((finished) => (turn = { emit: options.emit, finished }));
        if (!session) open(options);
        else if (options.model && options.model !== model) await session.setModel((model = options.model));
        startTurn(options, model, warnings);
        warnings = [];
        options.abortSignal?.addEventListener("abort", () => (steers.clear(), session?.interrupt()), { once: true });
        send(toContent(options.prompt));
        return {
          done,
          submitToolApproval: async ({ approvalId, approved, reason, session }: { approvalId: string; approved: boolean; reason?: string; session?: boolean }) => {
            approvals.get(approvalId)?.({ approved, reason, session });
            approvals.delete(approvalId);
          },
          // Steering: Claude reads a message sent mid-turn at its next step, and echoes it then.
          submitUserMessage: (text: string) =>
            new Promise<void>((taken) => {
              const uuid = crypto.randomUUID();
              steers.set(uuid, taken);
              send(text, uuid);
            }),
          submitToolResult: noHostTools,
        };
      }

      return {
        promptTurn,
        async setPermissionMode(next) {
          mode = next;
          await session?.setPermissionMode(next);
        },
        state: () => ({ claudeSessionId: sessionId }),
        close: () => {
          session?.close();
          session = undefined;
        },
        async compact(instructions) {
          const control = await promptTurn({ prompt: `/compact ${instructions ?? ""}`.trim(), emit: () => {}, tools: [], skills: [] });
          await control.done;
        },
      };
    },
    { builtinTools: claudeCodeTools, supportsBuiltinToolApprovals: true, lifecycleStateSchema, permissionModes: claudePermissionModes, models: (sandbox) => models(sandbox, settings), health: (sandbox) => health(sandbox, settings), commands: (sandbox, workDir) => commands(sandbox, workDir, settings) },
  );

/** Claude Code's tools that start a subagent: Agent, once Task. */
const agentTools = ["Agent", "Task"];
type TaskMessage = Extract<SDKMessage, { type: "system"; subtype: "task_started" | "task_progress" | "task_updated" | "task_notification" }>;
const isTask = (message: SDKMessage | SessionTitleChanged): message is TaskMessage =>
  message.type === "system" && ["task_started", "task_progress", "task_updated", "task_notification"].includes(message.subtype);
const field = (value: unknown, key: string): unknown => (typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined);
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : undefined);

/**
 * A turn's subagents: their messages (with a `parent_tool_use_id`) as steps under the Agent call that started them
 * (`nestUnder`), whole (the CLI streams no subagent's deltas); and what the Agent call, its result and the task_*
 * messages say of each run (`subagentPart`). `toolNames` is the adapter's, by call id.
 */
export function subagentSteps(emit: Emit, toolNames: Map<string, string>) {
  /** The Agent calls of the session, and the call of each task (a subagent's `agentID` is its task's id). */
  const calls = new Set<string>();
  const tasks = new Map<string, string>();
  /** Subagents' calls already sent, so a call that asked first is not sent again. */
  const sent = new Set<string>();
  /** A subagent's call, under its parent; none: among the main agent's calls. */
  const call = (parent: string | undefined, id: string, name: string, input: unknown) => {
    if (sent.has(id)) return;
    sent.add(id);
    toolNames.set(id, name);
    const part = { type: "tool-call", toolCallId: id, ...nameTool(name), input: JSON.stringify(input), providerExecuted: true } as const;
    emit(parent ? nestUnder(part, parent) : part);
    if (agentTools.includes(name)) started(id, name, input);
  };
  function started(id: string, name: string, input: unknown) {
    if (!agentTools.includes(name)) return;
    calls.add(id);
    const subagentType = text(field(input, "subagent_type"));
    emit(subagentPart(id, { status: "running", description: text(field(input, "description")), agentType: subagentType, prompt: text(field(input, "prompt")), model: text(field(input, "model")) }));
  }
  /** A task's news, for the run of the Agent call it belongs to. */
  function task(message: TaskMessage) {
    const id = message.subtype === "task_started" || message.subtype === "task_progress" || message.subtype === "task_notification" ? (message.tool_use_id ?? tasks.get(message.task_id)) : tasks.get(message.task_id);
    if (!id || !calls.has(id)) return;
    tasks.set(message.task_id, id);
    const usage = (reported: { total_tokens: number; tool_uses: number; duration_ms: number } | undefined) =>
      reported && { totalTokens: reported.total_tokens, toolUses: reported.tool_uses, durationMs: reported.duration_ms };
    switch (message.subtype) {
      case "task_started":
        return emit(subagentPart(id, { description: message.description || undefined, agentType: message.subagent_type, prompt: message.prompt, background: message.is_backgrounded }));
      case "task_progress":
        return emit(subagentPart(id, { usage: usage(message.usage), summary: message.summary }));
      case "task_updated": {
        const { status, is_backgrounded, error } = message.patch;
        const ended = status === "completed" ? "done" : status === "failed" ? "failed" : status === "killed" ? "stopped" : undefined;
        return emit(subagentPart(id, { status: ended, background: is_backgrounded, error }));
      }
      case "task_notification":
        return emit(subagentPart(id, { status: message.status === "completed" ? "done" : message.status, result: text(message.summary), usage: usage(message.usage) }));
    }
  }
  return {
    /** A message of a subagent, or of its task: true once handled (the main conversation's own are not). */
    message(message: SDKMessage | SessionTitleChanged) {
      if (isTask(message)) return (task(message), true);
      const parent = "parent_tool_use_id" in message ? message.parent_tool_use_id : null;
      if (!parent) return false;
      if (message.type === "assistant") {
        message.message.content.forEach((block, index) => {
          const id = `${message.uuid}:${index}`;
          const said = (kind: "text" | "reasoning", delta: string) => {
            emit(nestUnder({ type: `${kind}-start`, id }, parent));
            emit(nestUnder({ type: `${kind}-delta`, id, delta }, parent));
            emit(nestUnder({ type: `${kind}-end`, id }, parent));
          };
          if (block.type === "text" && block.text) said("text", block.text);
          else if (block.type === "thinking" && block.thinking) said("reasoning", block.thinking);
          else if (block.type === "tool_use") call(parent, block.id, block.name, block.input);
        });
      } else if (message.type === "user") {
        for (const part of toolResults(message, toolNames)) (emit(nestUnder(part, parent)), returned(part));
      }
      return true;
    },
    /** The main agent called `name`: an Agent call starts a run. */
    started,
    /** A subagent's call asks for approval: its part, if its message has not come yet, under the subagent whose task asks. */
    asking(name: string, input: unknown, id: string, agentID: string | undefined) {
      // A subagent whose task is not known yet asks among the main agent's calls: an approval with no call to stand
      // on would fail the turn.
      if (agentID) call(tasks.get(agentID), id, name, input);
    },
    returned,
  };
  /** An Agent call returned: its report and totals (a foreground run's end), that it runs on in the background, or its error. */
  function returned({ toolCallId: id, result, isError }: ToolResultPart) {
    if (!calls.has(id)) return;
    if (isError) return emit(subagentPart(id, { status: "failed", error: text(result) ?? "The agent failed" }));
    const status = field(result, "status");
    if (status === "async_launched" || status === "remote_launched") return emit(subagentPart(id, { background: true }));
    const content = field(result, "content");
    const report = Array.isArray(content) ? content.flatMap((block) => (typeof field(block, "text") === "string" ? [String(field(block, "text"))] : [])).join("\n\n") : text(result);
    const number = (key: string) => (typeof field(result, key) === "number" ? Number(field(result, key)) : undefined);
    emit(subagentPart(id, { status: "done", result: report || undefined, usage: { totalTokens: number("totalTokens"), toolUses: number("totalToolUseCount"), durationMs: number("totalDurationMs") } }));
  }
}

/**
 * What a headless CLI (2.1.x) sends when the session's custom title is set or
 * changes (`--name`, a `rename_session` from claude.ai or the host, a /rename
 * before a resume), and at startup when it already has one; the Agent SDK's
 * `SDKMessage` does not type it yet. Its own generated titles (the JSONL's
 * `ai-title`) are made only by the interactive CLI, or on a
 * `generate_session_title` control request, and are never sent.
 */
type SessionTitleChanged = { type: "system"; subtype: "session_title_changed"; title: string; uuid?: string; session_id?: string };

type ContentBlock = Exclude<SDKUserMessage["message"]["content"], string>[number];
type ToolResultBlock = Extract<ContentBlock, { type: "tool_result" }>;
type ToolResultPart = Extract<HarnessV1StreamPart, { type: "tool-result" }>;

/**
 * A user message's tool results, the main agent's or a subagent's, as `tool-result` parts named as the harness
 * declares their tools; each call's name is forgotten from `toolNames` (the adapter's, by call id). The CLI's
 * structured result (`BashOutput`, …) belongs to the message's only tool result.
 */
function toolResults(message: Extract<SDKMessage, { type: "user" }>, toolNames: Map<string, string>): ToolResultPart[] {
  const content = message.message.content;
  const blocks = Array.isArray(content) ? content.flatMap((block) => (block.type === "tool_result" ? [block] : [])) : [];
  return blocks.map((block) => {
    const nativeName = toolNames.get(block.tool_use_id) ?? "unknown";
    toolNames.delete(block.tool_use_id);
    const { toolName, dynamic } = nameTool(nativeName);
    const { result, isError } = toolResult(nativeName, block, blocks.length === 1 ? message.tool_use_result : undefined);
    return { type: "tool-result", toolCallId: block.tool_use_id, toolName, result, isError, dynamic };
  });
}

/**
 * A tool's result as the harness reports it: the CLI's `structured` one (`BashOutput`, …) where it sent one, else its
 * text. A command that exited non-zero is no error of the tool: it ran, and its result is its output and exit code
 * (the CLI says `Exit code 2` over its output), as Codex reports one. Other errors are their message alone, without
 * the CLI's `<tool_use_error>` tags.
 */
export function toolResult(nativeName: string, block: ToolResultBlock, structured: unknown): { result: NonNullable<JSONValue>; isError: boolean } {
  const text = typeof block.content === "string" ? block.content : (block.content ?? []).map((part) => ("text" in part ? part.text : "")).join("");
  // The CLI's results are JSON.
  if (!block.is_error) return { result: (structured ?? text) as NonNullable<JSONValue>, isError: false };
  const message = text.replace(/<\/?tool_use_error>/g, "").replace(/^Error: /, "").trim();
  const exited = nativeName === "Bash" ? /^Exit code (\d+)\n?/.exec(message) : null;
  if (!exited) return { result: message || "The tool failed", isError: true };
  const output = { stdout: message.slice(exited[0].length), stderr: "", interrupted: false, exitCode: Number(exited[1]) } satisfies BashOutput;
  return { result: output, isError: false };
}
type ImageType = Extract<Extract<ContentBlock, { type: "image" }>["source"], { type: "base64" }>["media_type"];
const imageTypes: string[] = ["image/jpeg", "image/png", "image/gif", "image/webp"] satisfies ImageType[];
const isImageType = (type: string): type is ImageType => imageTypes.includes(type);

function toContent(prompt: HarnessV1Prompt): SDKUserMessage["message"]["content"] {
  const content = promptContent(prompt);
  if (typeof content === "string") return content;
  return content.map((part): ContentBlock => {
    if (part.type === "text") return part;
    if (!isImageType(part.mediaType)) throw new HarnessCapabilityUnsupportedError({ message: `Claude Code reads no ${part.mediaType} images.`, harnessId: "claude-code" });
    return { type: "image", source: { type: "base64", media_type: part.mediaType, data: part.data } };
  });
}

/** Claude Code's models, from a short-lived CLI that is asked and closed (no prompt, nothing billed). */
async function models(sandbox: SandboxSession, settings: Options) {
  const command = [settings.pathToClaudeCodeExecutable ?? "claude", ...route({}).args];
  const asking = query({ prompt: (async function* () {})(), websocket: { url: sandboxSocketUrl(sandbox, command) } });
  try {
    return (await asking.supportedModels()).map((model) => ({ id: model.value, label: model.displayName, description: model.description }));
  } finally {
    asking.close();
  }
}

/**
 * Claude Code's slash commands in `workDir` (its own, the user's, the project's, plugins' and MCP servers' prompts) and
 * its subagents, from what a short-lived CLI answers to the Agent SDK's initialize: nothing sent, nothing billed.
 */
async function commands(sandbox: SandboxSession, workDir: string, settings: Options): Promise<SlashCommand[]> {
  const command = [settings.pathToClaudeCodeExecutable ?? "claude", ...route({}).args];
  const asking = query({ prompt: (async function* () {})(), websocket: { url: sandboxSocketUrl(sandbox, command, workDir) } });
  try {
    const { commands, agents } = await asking.initializationResult();
    return [
      ...commands.map(({ name, description, argumentHint, builtin }): SlashCommand => ({ name, description: description || undefined, argumentHint: argumentHint || undefined, kind: builtin ? "builtin" : "command" })),
      ...agents.map(({ name, description }): SlashCommand => ({ name, description: description || undefined, kind: "agent" })),
    ];
  } finally {
    asking.close();
  }
}

/** `claude --version` and `claude auth status`, at once: no session, nothing billed. */
async function health(sandbox: SandboxSession, settings: Options): Promise<Health> {
  const claude = settings.pathToClaudeCodeExecutable ?? "claude";
  const run = (command: string) => Promise.resolve(sandbox.run({ command })).catch(() => undefined);
  const [version, status] = await Promise.all([run(`${claude} --version`), run(`${claude} auth status`)]);
  if (!version || version.exitCode !== 0) return { installed: false, message: "Install Claude Code: npm install -g @anthropic-ai/claude-code" };
  const installed = { installed: true, version: version.stdout.trim().split(" ")[0] };
  try {
    const { loggedIn } = JSON.parse(status?.stdout ?? "") as { loggedIn?: boolean };
    return { ...installed, signedIn: Boolean(loggedIn), message: loggedIn ? "Ready" : "Sign in: run `claude` in a terminal and /login" };
  } catch {
    return { ...installed, message: "Ready" };
  }
}
