// Claude Code harness: the Agent SDK's `query()` driving the user's `claude` CLI in a sandbox. Settings are the SDK's `Options`; `routes` places each.
import { type HarnessV1CallWarning } from "@ai-sdk/harness";
import type { ModelUsage, Options, PermissionMode as ClaudePermissionMode, PermissionResult, PermissionUpdate } from "@anthropic-ai/claude-agent-sdk";
import {
  type CanUseTool,
  query,
  type Query,
  type SDKMessage,
  type SDKResultMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk/browser";
import { z } from "zod";
import { toContent, toolResults } from "./claude-content";
import { claudeInput, claudeQuestions } from "./claude-question";
import { commands, health, models } from "./claude-info";
import { autoCompactWindowOption, claudeFeatureOptions, claudeLaunchOptions, launchSettings as claudeLaunchSettings, route } from "./claude-options";
import { apiBaseURLOption } from "./settings";
import { type SessionTitleChanged, subagentSteps } from "./claude-subagents";
import { claudeCodeTools, nameTool } from "./claude-tools";
import { claudeHostTools } from "./claude-host-tools";
import { type AdapterTurn, adapterTurn, defineHarness, type Emit, type HarnessContext, HarnessSignInError, type PermissionMode, type PromptControl, type PromptTurnOptions, startTurn } from "./define";
import { withSandboxSocket } from "./socket";
import { deferred } from "../lib/deferred";
import * as icon from "../ui/icon";

export const claudePermissionModes = [
  { id: "default", label: "Default", description: "Standard behavior: prompts for dangerous operations.", icon: icon.locked, isDefault: true, access: "approval-required" },
  { id: "acceptEdits", label: "Accept edits", description: "Auto-accepts file edits.", icon: icon.edit, access: "auto-accept-edits" },
  { id: "plan", label: "Plan", description: "Planning mode: no tools run.", icon: icon.plan, access: "read-only" },
  { id: "auto", label: "Auto", description: "A model classifier approves or denies each call, prompting when it cannot decide.", icon: icon.permissionAuto, access: "auto-accept-edits" },
  { id: "dontAsk", label: "Don't ask", description: "Never prompts: denies what is not pre-approved.", icon: icon.blocked, access: "read-only" },
  { id: "bypassPermissions", label: "Bypass permissions", description: "Bypasses all permission checks.", icon: icon.permissionBypass, dangerous: true, access: "full" },
] as const satisfies readonly PermissionMode<ClaudePermissionMode>[];
/** The AI SDK's start option, for hosts that set only that. */
const specModes = { "allow-all": "bypassPermissions", "allow-edits": "acceptEdits", "allow-reads": "default" } as const satisfies Record<string, ClaudePermissionMode>;

/** Allows like calls for the rest of the session: Claude's own suggestions kept to the session, or a rule for the tool. */
export function allowForSession(toolName: string, suggestions: PermissionUpdate[] | undefined): PermissionUpdate[] {
  const updates = (suggestions ?? []).map((suggestion): PermissionUpdate => ({ ...suggestion, destination: "session" }));
  return updates.length ? updates : [{ type: "addRules", rules: [{ toolName }], behavior: "allow", destination: "session" }];
}

const totalsSchema = z.object({ cost: z.number(), input: z.number(), output: z.number(), cacheRead: z.number(), cacheWrite: z.number() });
type Totals = z.infer<typeof totalsSchema>;
const zero: Totals = { cost: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const lifecycleStateSchema = z.object({ claudeSessionId: z.string().optional(), totals: totalsSchema.optional() });
const delta = (current: number, previous: number | undefined) => previous !== undefined && current >= previous ? current - previous : undefined;

function totalsOf(message: SDKResultMessage): Totals {
  const usage = message.usage;
  return { cost: message.total_cost_usd, input: usage.input_tokens, output: usage.output_tokens,
    cacheRead: usage.cache_read_input_tokens ?? 0, cacheWrite: usage.cache_creation_input_tokens ?? 0 };
}

/** What the turn's last request to the model reported (the main thread's): the prompt it sent and what it wrote to the cache. */
const requestSchema = z.object({ tokens: z.number(), cacheWrite5m: z.number(), cacheWrite1h: z.number() });
type Request = z.infer<typeof requestSchema>;

const fiveMinutes = 5 * 60_000;
const oneHour = 60 * 60_000;

/**
 * How long Anthropic keeps the prompt cached after a reply, from what its last request wrote (as T3 Code reads it):
 * a write with a 1 hour lifetime, else a 5 minute one. A request served wholly from the cache wrote nothing, so the
 * lifetime is unknown for it (no suggestion); it refreshed the cache, but not by how much.
 */
export const claudePromptCache: NonNullable<HarnessContext["promptCache"]> = (finish) => {
  const request = requestSchema.safeParse(finish.lastRequest).data;
  const ttlMs = request && (request.cacheWrite1h > 0 ? oneHour : request.cacheWrite5m > 0 ? fiveMinutes : undefined);
  return request && ttlMs !== undefined ? { ttlMs, tokens: request.tokens } : undefined;
};

/** The context window of the model that answered last (`modelId`), as the session's per-model totals give it. */
const windowsSchema = z.record(z.string(), z.object({ contextWindow: z.number().optional() }));

/** The conversation's size after a reply: its last request's prompt and answer, which the next request sends again. */
export const claudeContextWindow: NonNullable<HarnessContext["window"]> = (finish) => {
  const request = requestSchema.safeParse(finish.lastRequest).data;
  if (!request) return undefined;
  const model = typeof finish.modelId === "string" ? finish.modelId : undefined;
  const window = model === undefined ? undefined : windowsSchema.safeParse(finish.sessionModelUsage).data?.[model]?.contextWindow;
  return { tokens: request.tokens, ...(window ? { window } : {}) };
};

export type ClaudeCodeFinishMetadata = {
  sessionId: string;
  lastRequest?: Request;
  costUsd?: number;
  sessionCostUsd?: number;
  durationMs: number;
  numTurns: number;
  modelId?: string;
  /** Running totals for the native session, including subagents. */
  sessionModelUsage?: Record<string, ModelUsage>;
};

export const createClaudeCode = (settings: Options = {}) =>
  defineHarness(
    "claude-code",
    (start, resumed, events) => {
      let sessionId = resumed?.claudeSessionId;
      // Native results include the running total, including spend restored on resume.
      let totals = resumed?.totals ?? (sessionId || settings.resume ? undefined : zero);
      let model = settings.model;
      let reportedModel: string | undefined;
      let selectedModel: string | undefined;
      let launchSettings: string | undefined;
      let launchOptions: Pick<PromptTurnOptions, "effort" | "options" | "tools"> = { tools: [] };
      type Cli = { query: Query; send: (message: SDKUserMessage) => void };
      let cli: Cli | undefined;
      let mode: ClaudePermissionMode = settings.permissionMode ?? (start.permissionMode ? specModes[start.permissionMode] : "default");
      let turn: AdapterTurn | undefined;
      /** Results the CLI still owes for turns stopped here: they come after the stop, with what it said before them. */
      let owed = 0;
      /** The CLI was interrupted to read a steer at once (`deliverNow`): the result of the step it cut short is not this turn's end. */
      let rushed = false;
      let warnings: HarnessV1CallWarning[] = [];
      /** The turn's last request of the main agent; none after a compaction, whose summary is no cached prompt. */
      let lastRequest: Request | undefined;
      const approvals = new Map<string, (answer: { approved: boolean; reason?: string; session?: boolean }) => void>();
      const toolNames = new Map<string, string>(); // native names by tool call id
      // The host's tools run in the host: a call goes to the open turn, shown once, as the host's call.
      const hostTools = claudeHostTools(() => turn);
      // News of a subagent goes to the open turn, else out of turn: a background run outlives its turn.
      const subagents = subagentSteps((part) => (turn ? turn.emit(part) : events.unprompted.part(part)), toolNames);
      const blocks = new Map<number, { kind: "text" | "reasoning" | "tool"; id: string }>();
      let messageId = "";

      const send = (content: SDKUserMessage["message"]["content"], uuid?: SDKUserMessage["uuid"]) =>
        cli?.send({ type: "user", message: { role: "user", content }, parent_tool_use_id: null, uuid });

      /** Ends what a subagent asks when the CLI goes: its questions outlive the turn, so no turn ends them. */
      const subagentAsks = new Set<() => void>();
      const endAsks = () => (subagentAsks.forEach((end) => end()), subagentAsks.clear());

      /** Asks the user an `AskUserQuestion` call's questions: a subagent's for its run (which may outlive the turn), the main agent's in its turn. */
      async function askQuestions(input: Record<string, unknown>, agentID: string | undefined, signal: AbortSignal): Promise<PermissionResult> {
        const questions = claudeQuestions(input);
        const parent = subagents.parent(agentID);
        const gone = new AbortController();
        const end = () => gone.abort();
        signal.addEventListener("abort", end, { once: true });
        subagentAsks.add(end);
        try {
          const ask = parent ? events.ask : turn?.ask;
          if (!questions.length || !ask) return { behavior: "deny", message: "No conversation turn is open to ask the user: ask again once it is." };
          const reply = await ask(questions, { parent, signal: gone.signal });
          return "answers" in reply ? { behavior: "allow", updatedInput: claudeInput(input, questions, reply.answers) } : { behavior: "deny", message: "The user skipped the question." };
        } finally {
          subagentAsks.delete(end);
          signal.removeEventListener("abort", end);
        }
      }

      const askHost: CanUseTool = (tool, input, { toolUseID, suggestions, agentID, signal }) => {
        if (tool === "AskUserQuestion") return askQuestions(input, agentID, signal);
        // A host tool's approval is the host's, once it runs the call.
        if (hostTools.owns(tool)) return Promise.resolve({ behavior: "allow", updatedInput: input });
        // With no turn open there is no one to ask: a background subagent's call is denied, and says why.
        const asking = turn;
        if (!asking) return Promise.resolve({ behavior: "deny", message: "No conversation turn is open to ask the user: ask again once it is." });
        return new Promise((resolve) => {
          approvals.set(toolUseID, ({ approved, reason, session }) =>
            resolve(
              !approved ? { behavior: "deny", message: reason ?? "Denied by the user." }
              : session ? { behavior: "allow", updatedInput: input, updatedPermissions: allowForSession(tool, suggestions), decisionClassification: "user_permanent" }
              : ({ behavior: "allow", updatedInput: input, decisionClassification: "user_temporary" } satisfies PermissionResult),
            ),
          );
          // A subagent's call may ask before its message comes: its part comes first, for the approval to stand on.
          subagents.asking(tool, input, toolUseID, agentID);
          asking.emit({ type: "tool-approval-request", approvalId: toolUseID, toolCallId: toolUseID });
        });
      };

      async function open(first: PromptTurnOptions, launch: ReturnType<typeof claudeLaunchOptions>) {
        const maxTurns = first.options?.maxTurns;
        const fallbackModel = first.options?.fallbackModel;
        const flags = await claudeLaunchSettings(start.sandboxSession, settings.settings, settings.cwd ?? start.sessionWorkDir, launch);
        const options: Options = {
          ...settings, cwd: settings.cwd ?? start.sessionWorkDir,
          settings: { ...flags, ...(settings.sandbox ? { sandbox: settings.sandbox } : {}) }, sandbox: undefined,
          model: first.model ?? settings.model, resume: sessionId ?? settings.resume,
          effort: first.effort && first.effort !== "provider-default" && first.effort !== "none" && first.effort !== "minimal" ? first.effort : settings.effort,
          maxTurns: typeof maxTurns === "number" ? maxTurns : settings.maxTurns,
          fallbackModel: typeof fallbackModel === "string" ? fallbackModel : settings.fallbackModel,
        };
        model = options.model;
        if (first.instructions && !options.systemPrompt) options.systemPrompt = { type: "preset", preset: "claude_code", append: first.instructions };
        options.permissionMode = mode;
        const hostServers = hostTools.server(first.tools);
        // The host's tools are pre-approved for the CLI: "Don't ask" would deny them before the host is asked.
        options.allowedTools = [...(options.allowedTools ?? []), ...hostTools.allowed()];
        // Lets the session switch to Full access later; it grants nothing by itself.
        options.allowDangerouslySkipPermissions ??= true;
        options.canUseTool ??= askHost;
        // A subagent's words and thoughts too, not only its calls: its panel shows its whole transcript.
        options.forwardSubagentText ??= true;
        const { args, warnings: unsupported } = route(options);
        warnings = unsupported;
        const sdkServers = Object.entries(options.mcpServers ?? {}).filter(([, server]) => server.type === "sdk");
        const command = [options.pathToClaudeCodeExecutable ?? "claude", ...args];
        const { abortController, canUseTool, hooks, onElicitation, onUserDialog, supportedDialogKinds, promptSuggestions } = options;
        const inbox = mailbox<SDKUserMessage>();
        const opened = withSandboxSocket({ sandbox: start.sandboxSession, argv: command, cwd: options.cwd, stderr: options.stderr }, (websocket) =>
          query({
            abortController, canUseTool, hooks, onElicitation, onUserDialog, supportedDialogKinds, promptSuggestions, websocket,
            prompt: inbox.messages(),
            mcpServers: { ...Object.fromEntries(sdkServers), ...hostServers },
            jsonSchema: options.outputFormat?.type === "json_schema" ? options.outputFormat.schema : undefined,
          }),
        );
        const current = (cli = { query: opened, send: inbox.push });
        owed = 0;
        void listen(current);
      }

      /**
       * Follows the CLI until it exits: a turn it leaves running fails with why (the SDK's error, else that it exited).
       * One closed here (`quit`) is followed no more.
       */
      async function listen(current: Cli) {
        let failure: unknown = new Error("Claude Code exited mid-turn");
        try {
          for await (const message of current.query) {
            if (cli !== current) return;
            handle(message);
          }
        } catch (error) {
          failure = error;
        }
        if (cli !== current) return;
        cli = undefined;
        if (turn || owed) totals = undefined;
        // What it ran in the background ends with it.
        subagents.abandon("Claude Code exited");
        endAsks();
        turn?.fail(failure);
        turn = undefined;
      }

      /** Ends the CLI, and with it every message it holds; the next turn starts another, resuming the session. */
      function quit() {
        if (owed) totals = undefined;
        if (cli) subagents.abandon("Claude Code was closed");
        endAsks();
        cli?.query.close();
        cli = undefined;
      }

      function failTurn(error: Error) {
        const failed = turn;
        if (!failed) return;
        turn = undefined;
        totals = undefined;
        blocks.clear();
        // A retry should pick up refreshed credentials and ignore this process's late result.
        quit();
        failed.fail(error);
      }

      function handle(message: SDKMessage | SessionTitleChanged) {
        if (message.type === "system" && message.subtype === "session_title_changed") return events.title(message.title);
        if (message.type === "system" && message.subtype === "init") {
          if (sessionId && sessionId !== message.session_id) totals = undefined;
          sessionId = message.session_id;
          model = message.model;
          return;
        }
        if (message.type === "conversation_reset") {
          sessionId = message.new_conversation_id;
          totals = zero;
          return;
        }
        // What a stopped turn still sends, up to its result, is dropped.
        if (owed) {
          if (message.type === "result") {
            owed--;
            totals = message.subtype === "success" && !message.is_error ? totalsOf(message) : undefined;
          }
          return;
        }
        if (subagents.message(message)) return;
        // The CLI answers a finished background task by itself: its reply is a turn nobody prompted.
        if (!turn && startsReply(message)) turn = unpromptedTurn();
        const emit: Emit = (part) => turn?.emit(part);
        if (message.type === "system" && message.subtype === "compact_boundary") {
          const { trigger, pre_tokens, post_tokens } = message.compact_metadata;
          emit({ type: "compaction", trigger, summary: "", tokensBefore: pre_tokens, tokensAfter: post_tokens });
          lastRequest = undefined;
        } else if (message.type === "stream_event") {
          const event = message.event;
          if (event.type === "message_start") {
            messageId = event.message.id;
            reportedModel = event.message.model;
          }
          else if (event.type === "content_block_start") {
            const block = event.content_block;
            if (block.type === "tool_use") {
              if (hostTools.owns(block.name)) return;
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
          turn?.took(message.uuid);
        } else if (message.type === "assistant") {
          if (!message.parent_tool_use_id && message.error) {
            const detail = message.message.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n").trim();
            const reason = detail || `Claude Code reported ${message.error.replaceAll("_", " ")}.`;
            return failTurn(message.error === "authentication_failed" || message.error === "oauth_org_not_allowed"
              ? new HarnessSignInError(`${reason}\n\nSign in to Claude Code on this machine, then retry.`)
              : new Error(reason));
          }
          // Synthetic messages (a rejection's) carry no usage.
          const usage = message.parent_tool_use_id ? undefined : message.message.usage;
          if (usage) {
            const { input_tokens, cache_read_input_tokens, cache_creation_input_tokens, output_tokens, cache_creation } = usage;
            lastRequest = {
              tokens: input_tokens + (cache_read_input_tokens ?? 0) + (cache_creation_input_tokens ?? 0) + output_tokens,
              cacheWrite5m: cache_creation?.ephemeral_5m_input_tokens ?? 0,
              cacheWrite1h: cache_creation?.ephemeral_1h_input_tokens ?? 0,
            };
          }
          for (const block of message.message.content) {
            if (block.type !== "tool_use") continue;
            toolNames.set(block.id, block.name);
            if (hostTools.owns(block.name)) continue;
            emit({ type: "tool-call", toolCallId: block.id, ...nameTool(block.name), input: JSON.stringify(block.input), providerExecuted: true });
            subagents.started(block.id, block.name, block.input);
          }
        } else if (message.type === "user") {
          for (const part of toolResults(message, toolNames)) if (!hostTools.owns(part.toolName)) (emit(part), subagents.returned(part));
        } else if (message.type === "result") {
          if (message.is_error && message.subtype === "success") return failTurn(new Error(message.result.trim() || "Claude Code reported an error without details."));
          // The step `deliverNow` interrupted ends with an error result, then the steer's own turn begins: one reply goes on.
          // TODO: unverified against a real CLI (no billed prompts): its order against the steer's echo; `turn.unread` covers one order.
          if (rushed && message.subtype === "error_during_execution") return void (rushed = false);
          // A steer sent too late for this turn starts the CLI's next one: its reply goes on in this turn.
          if (!turn || turn.unread) return;
          const ending = turn;
          turn = undefined;
          if (message.subtype !== "success") ending.emit({ type: "error", error: new Error(message.errors.join("\n") || message.subtype) });
          const next = totalsOf(message);
          const previous = totals;
          totals = message.subtype === "success" ? next : undefined;
          const costUsd = delta(next.cost, previous?.cost);
          const input = delta(next.input, previous?.input);
          const output = delta(next.output, previous?.output);
          const cacheRead = delta(next.cacheRead, previous?.cacheRead);
          const cacheWrite = delta(next.cacheWrite, previous?.cacheWrite);
          ending.finish(
            { unified: message.subtype === "success" ? "stop" : message.subtype === "error_max_turns" ? "length" : "error", raw: message.subtype },
            {
              inputTokens: { total: input === undefined || cacheRead === undefined || cacheWrite === undefined ? undefined : input + cacheRead + cacheWrite,
                noCache: input, cacheRead: message.usage.cache_read_input_tokens == null ? undefined : cacheRead, cacheWrite: message.usage.cache_creation_input_tokens == null ? undefined : cacheWrite },
              outputTokens: { total: output, text: undefined, reasoning: undefined },
            },
            { "claude-code": {
              sessionId: message.session_id, sessionCostUsd: next.cost, ...(lastRequest ? { lastRequest } : {}), durationMs: message.duration_ms, numTurns: message.num_turns,
              ...(costUsd !== undefined ? { costUsd } : {}),
              ...(reportedModel ? { modelId: reportedModel } : {}),
              ...(message.modelUsage ? { sessionModelUsage: message.modelUsage } : {}),
            } satisfies ClaudeCodeFinishMetadata },
          );
        }
      }

      /** Makes `sink`'s the running turn: stopping it interrupts the CLI. */
      function begin(sink: Pick<PromptTurnOptions, "emit" | "abortSignal">) {
        const current = (turn = adapterTurn(sink));
        reportedModel = undefined;
        lastRequest = undefined;
        rushed = false;
        current.onStop((unread) => {
          if (turn === current) turn = undefined;
          // Steers the CLI holds unread would start a turn of their own once this one stops (an interrupt leaves them
          // queued): the CLI goes, and they with it (the turn gave them back to the user).
          if (unread.length) return quit();
          // Else it is interrupted, and still owes the turn's result.
          owed++;
          void cli?.query.interrupt().catch(() => {}); // best effort: a CLI that is gone ends the turn through `listen`
        });
        return current;
      }

      /** Whether `message` is the start of the CLI's own reply: the first words of the main agent, outside any subagent. */
      const startsReply = (message: SDKMessage) =>
        (message.type === "stream_event" && message.parent_tool_use_id === null && message.event.type === "message_start")
        || (message.type === "assistant" && message.parent_tool_use_id === null);

      /** What the host steers `current` with. */
      const controlOf = (current: AdapterTurn): PromptControl => ({
        done: current.done,
        submitToolApproval: async ({ approvalId, approved, reason, session }: { approvalId: string; approved: boolean; reason?: string; session?: boolean }) => {
          approvals.get(approvalId)?.({ approved, reason, session });
          approvals.delete(approvalId);
        },
        // Steering: Claude reads a message sent mid-turn at its next step, and echoes it then. Its images and files go as
        // a prompt's do: the CLI's input stream takes a user message of any content.
        submitUserMessage(message) {
          // A file it cannot read is refused before anything waits on the CLI.
          const content = toContent(message);
          const uuid = crypto.randomUUID();
          const taken = current.steer(uuid);
          if (!current.ended) send(content, uuid);
          return taken;
        },
        // The CLI's own ways to read a held steer now (no stop and no new turn, so the turn's result and usage stay one):
        // Ctrl+B (`backgroundTasks`) moves the foreground shell commands and subagents to the background, so the step
        // ends at once and the CLI reads the steer next; with nothing to move, `interrupt` ends the step and the CLI
        // reads the messages it holds (an interrupt keeps them queued). Background runs the CLI keeps are its own call.
        async deliverNow() {
          const active = cli?.query;
          if (!active || current.ended) return;
          if (await active.backgroundTasks().catch(() => false) || current.ended) return;
          rushed = true;
          await active.interrupt().catch(() => void (rushed = false));
        },
        submitToolResult: hostTools.submit,
      });

      /** A turn the CLI starts by itself, opened with the host; none when no host takes it (its messages are dropped). */
      function unpromptedTurn() {
        const sink = events.unprompted.turn();
        if (!sink) return undefined;
        const current = begin(sink);
        startTurn({ ...sink, tools: [], skills: [] }, model, []);
        sink.drive(controlOf(current));
        return current;
      }

      async function promptTurn(options: PromptTurnOptions) {
        const launch = claudeLaunchOptions(options.options);
        // The CLI serves the host's tools from its start: another set needs another CLI.
        const tools = options.tools.map((spec) => [spec.name, spec.description, spec.inputSchema, "annotations" in spec ? spec.annotations : undefined]);
        const config = JSON.stringify([options.effort ?? "provider-default", options.options?.maxTurns, options.options?.fallbackModel, launch, tools]);
        if (config !== launchSettings || (!options.model && selectedModel)) quit();
        if (!cli) await open(options, launch);
        else if (options.model && options.model !== selectedModel) {
          await cli.query.setModel(options.model);
          model = options.model;
        }
        selectedModel = options.model;
        launchSettings = config;
        launchOptions = { effort: options.effort, options: options.options, tools: options.tools };
        const current = begin(options);
        startTurn({ ...options, tools: options.tools.filter((tool) => !hostTools.serves(tool)) }, model, warnings);
        warnings = [];
        send(toContent(options.prompt));
        return controlOf(current);
      }
      return {
        promptTurn,
        async setPermissionMode(next) {
          mode = next;
          await cli?.query.setPermissionMode(next);
        },
        state: () => ({ claudeSessionId: sessionId, totals }),
        close: () => {
          turn?.fail(new Error("The session closed mid-turn"));
          turn = undefined;
          quit();
        },
        // Claude Code's own `/compact`, as its turn of its own: the host follows it like the CLI's reply to a background task.
        async compact(instructions, settings) {
          const sink = events.unprompted.turn("compaction");
          try {
            const control = await promptTurn({
              ...launchOptions, ...settings, model: settings?.model ?? selectedModel, prompt: `/compact ${instructions ?? ""}`.trim(),
              emit: sink?.emit ?? (() => {}), abortSignal: sink?.abortSignal, skills: [],
            });
            sink?.drive(control);
            await control.done;
          } catch (error) {
            sink?.emit({ type: "error", error });
            throw error;
          }
        },
      };
    },
    {
      supportsEffort: true,
      supportsHostTools: true,
      options: [
        apiBaseURLOption,
        autoCompactWindowOption,
        ...claudeFeatureOptions,
      ],
      context: { compact: true, promptCache: claudePromptCache, window: claudeContextWindow },
      builtinTools: claudeCodeTools, supportsBuiltinToolApprovals: true, supportsSessionApprovals: true, interrupts: true, lifecycleStateSchema, permissionModes: claudePermissionModes,
      models: (sandbox, workDir, options) => models(sandbox, settings, workDir, claudeLaunchOptions(options)),
      health: (sandbox) => health(sandbox, settings),
      commands: (sandbox, workDir, options) => commands(sandbox, workDir, settings, claudeLaunchOptions(options)),
    },
  );

/** Messages for one reader, in order: `push` them, and it reads `messages()` as they come. */
function mailbox<T>() {
  const queue: T[] = [];
  let arrived = deferred<void>();
  return {
    push(message: T) {
      queue.push(message);
      arrived.resolve();
    },
    async *messages() {
      while (true) {
        for (let next; (next = queue.shift()); ) yield next;
        arrived = deferred<void>();
        await arrived.promise;
      }
    },
  };
}

