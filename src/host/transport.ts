// An AI SDK `ChatTransport` over a harness session. Each sent message is a `Turn`: the harness's stream parts as UI
// message chunks (./chunks), joined by approval answers and mid-turn steering. A turn's chunks are kept while it runs,
// so a late reader (`reconnectToStream`: a mirror) replays the turn, then follows it live.
import type { HarnessV1Prompt, HarnessV1StartOptions, HarnessV1StreamPart } from "@ai-sdk/harness";
import { type ChatTransport, generateId, type Tool, type ToolSet } from "ai";
import { createToolModelOutput } from "ai/internal";
import { executeTool, isExecutableTool, type ToolResultOutput } from "@ai-sdk/provider-utils";
import { approvalOf, type Approval } from "../harness/approval";
import { type ApprovalDecision, type Harness, HarnessSignInError, isSubagentEvent, type PromptControl, type PromptTurnOptions, type Session } from "../harness/define";
import type { NativeOption } from "../harness/settings";
import { deferred } from "../lib/deferred";
import { messageOf } from "../lib/errors";
import { handoffPrompt, promptFile } from "./history";
import type { sessionAttachments } from "./attachments";
import { finishOf, harnessChunks, known, repairOrder, subagentRuns } from "./chunks";
import { toolDisplayValue, toolSpecs, toolValue } from "./tools";
import type { AgentChunk, AgentMessage, AgentMetadata } from "./messages";

type TurnSettings = Pick<AgentMetadata, "model" | "permissionMode"> & Pick<PromptTurnOptions, "effort" | "options"> & { harnessId?: string; optionRevision?: number };
type OptionContext = { requestedModel?: string; nativeModel?: string; optionRevision?: number };

type SessionHooks = {
  tools?: ToolSet;
  attachments?: ReturnType<typeof sessionAttachments>;
  settings(): TurnSettings;
  onTitle(title: string): void;
  onOptions?(options: NativeOption[], context: OptionContext): void;
  onTurn(): void;
  beforeSend?(): Promise<void>;
  olderHistory?(signal: AbortSignal): AsyncIterable<readonly AgentMessage[]>;
  onResumeState?(state: NonNullable<HarnessV1StartOptions["resumeFrom"]>): void;
  onAuthentication?(failure?: string): void;
};

/** The transport of one session; the host also drives the running turn through it (`steer`, `approve`, `replay`). */
export function harnessTransport(harness: Harness, start: Omit<HarnessV1StartOptions, "sessionId">, hooks: SessionHooks, restored = false) {
  let session: Promise<Session> | undefined;
  let turn: Turn | undefined;
  let resumeFrom = start.resumeFrom?.harnessId === harness.harnessId ? start.resumeFrom : undefined;
  let handoff = restored && !resumeFrom;
  let attempted = false;
  let stopOptions: (() => void) | undefined;
  let requestedOptions: Omit<OptionContext, "nativeModel"> = {};
  let stopTitle: (() => void) | undefined;
  let idleRelease: ReturnType<typeof setTimeout> | undefined;
  const keepWarm = () => {
    clearTimeout(idleRelease);
    idleRelease = undefined;
  };
  function closeSession() {
    keepWarm();
    const closing = session;
    session = undefined;
    stopTitle?.();
    stopTitle = undefined;
    stopOptions?.();
    stopOptions = undefined;
    requestedOptions = {};
    void closing?.then((opened) => opened.doDestroy(), () => {}).catch(() => {});
  }
  const open = (sessionId: string) => {
    if (session) return session;
    const opening = Promise.resolve(harness.doStart({ ...start, sessionId, resumeFrom })).then(
      (opened) => {
        if (session === opening) {
          if (!handoff) stopTitle = opened.observeTitle(hooks.onTitle);
          if (hooks.onOptions) stopOptions = opened.observeOptions?.((options, nativeModel) => {
            hooks.onOptions?.(options, { ...requestedOptions, nativeModel });
          });
        }
        return opened;
      },
      (error) => {
        if (session === opening) session = undefined;
        throw error;
      },
    );
    return (session = opening);
  };
  const running = () => turn?.running === true;
  const replay = () => (turn?.running ? turn.read() : null);
  return {
    resumeStreamIsReplay: true,
    async sendMessages({ chatId, messages, abortSignal }) {
      keepWarm();
      const prompt = messages.at(-1);
      turn?.stop();
      const previous = handoff ? messages.slice(0, -1) : undefined;
      if (handoff && attempted) closeSession();
      attempted = handoff;
      const { optionRevision, ...settings } = hooks.settings();
      const current = (turn = createTurn({
        harness,
        tools: harness.supportsHostTools ? hooks.tools : undefined,
        open: () => open(chatId),
        prompt: async (signal) => {
          if (hooks.beforeSend) await hooks.beforeSend();
          signal.throwIfAborted();
          const next = promptOf(prompt);
          const input = previous ? await handoffPrompt(previous, next, hooks.olderHistory?.(signal)) : next;
          signal.throwIfAborted();
          return preparePrompt(input, hooks.attachments);
        },
        onFinish: (opened) => {
          if (handoff) stopTitle = opened?.observeTitle(hooks.onTitle);
          handoff = false;
          hooks.onAuthentication?.();
          const state = opened?.resumeState?.();
          if (state) {
            resumeFrom = state;
            hooks.onResumeState?.(state);
          }
        },
        onAuthenticationFailure: (message) => hooks.onAuthentication?.(message),
        onPrompt: (requestedModel) => { requestedOptions = { requestedModel, optionRevision }; },
        ...settings,
        startedAt: prompt?.metadata?.createdAt ?? Date.now(),
      }));
      abortSignal?.addEventListener("abort", current.stop, { once: true });
      hooks.onTurn();
      return current.read();
    },
    reconnectToStream: async () => replay(),
    replay,
    running,
    releaseTurn() {
      if (turn?.running) return;
      turn = undefined;
      if (harness.idleReleaseMs !== undefined && resumeFrom && session && idleRelease === undefined) {
        idleRelease = setTimeout(closeSession, harness.idleReleaseMs);
      }
    },
    approve: async (approvalId: string, decision: ApprovalDecision) => turn?.approve(approvalId, decision),
    /**
     * Adds `text` to the running turn; false when none runs or its agent takes no message mid-turn. It waits as a
     * `data-steer` part until the agent takes it in, then joins the reply as a `steering-message` with the same id.
     */
    steer: async (text: string, settled?: (delivered: boolean) => void) => (await turn?.steer(text, settled)) ?? false,
    setPermissionMode: async (mode: string) => session?.then((opened) => opened.setPermissionMode(mode), () => {}),
    changeHarness(next: Harness, started: boolean) {
      closeSession();
      harness = next;
      resumeFrom = undefined;
      handoff = started;
      attempted = false;
    },
    close() {
      turn?.stop();
      closeSession();
      hooks.attachments?.close();
    },
  } satisfies ChatTransport<AgentMessage> & Record<string, unknown>;
}

type Turn = ReturnType<typeof createTurn>;

type TurnOptions = TurnSettings & {
  harness: Harness;
  tools?: ToolSet;
  open(): Promise<Session>;
  prompt(signal: AbortSignal): Promise<HarnessV1Prompt>;
  onFinish(session: Session | undefined): void;
  onAuthenticationFailure(message: string): void;
  onPrompt(model?: string): void;
  startedAt: number;
};

/**
 * One prompt's turn, which ends exactly once, however it ends (`finish`, an `error` part, the harness failing, `stop`,
 * or the harness returning without a finish): the harness is told to stop if it still runs, subagent runs are settled,
 * readers' streams close, and later parts are dropped.
 */
function createTurn({ harness, harnessId = harness.harnessId, tools = {}, open, prompt, model, permissionMode, effort, options, onFinish, onAuthenticationFailure, onPrompt, startedAt }: TurnOptions) {
  const log = replayLog();
  const stopping = new AbortController();
  const runs = subagentRuns(log.push);
  const repair = repairOrder();
  const chunks = harnessChunks((toolName) => !Object.hasOwn(harness.builtinTools, toolName));
  // A denied call's error result becomes the SDK's `tool-output-denied`.
  const asked = new Map<string, { toolCallId: string; approval: Approval; resolve?: (allowed: boolean) => void }>();
  const denied = new Set<string>();
  const doing = new Set<string>();
  /** The harness is through with the turn, so it needs no telling to stop. */
  let done = false;
  let reported: string | undefined;
  let opened: Session | undefined;

  function fail(error: unknown) {
    if (!log.ended && error instanceof HarnessSignInError) onAuthenticationFailure(error.message);
    end({ type: "error", errorText: messageOf(error) });
  }

  function end(last?: AgentChunk, finished = false) {
    if (log.ended) return;
    runs.settle(finished);
    if (last) log.push(last);
    log.close();
    for (const { resolve } of asked.values()) resolve?.(false);
    asked.clear();
    if (!done) stopping.abort();
  }

  const take = (part: HarnessV1StreamPart) => {
    if (log.ended) return;
    switch (part.type) {
      case "stream-start":
        reported = part.modelId;
        break;
      case "raw":
        if (isSubagentEvent(part.rawValue)) return runs.change(part.rawValue);
        break;
      case "tool-approval-request":
        return requestApproval(part);
      case "tool-result":
        if (part.isError && denied.delete(part.toolCallId)) return log.push({ type: "tool-output-denied", toolCallId: part.toolCallId });
        break;
      // The AI SDK ends a reply at its first error.
      case "error":
        return fail(part.error);
      case "finish":
        done = true;
        if (part.finishReason.unified === "stop" || part.finishReason.unified === "length") onFinish(opened);
        const completedAt = Date.now();
        return end(finishOf(part, { model: reported ?? model, reportedModel: reported, completedAt, durationMs: completedAt - startedAt }), part.finishReason.unified === "stop");
    }
    const mapped = chunks.map(part);
    mapped.forEach(log.push);
    if (part.type === "tool-call" && part.providerExecuted === false && !doing.has(part.toolCallId)) {
      const [call] = mapped;
      if (call?.type !== "tool-input-available") return;
      doing.add(part.toolCallId);
      void runTool(call).catch(fail);
    }
  };

  async function runTool(part: Extract<AgentChunk, { type: "tool-input-available" }>) {
    const started = await controlled;
    if (!started || log.ended) return;
    const { toolCallId, toolName } = part;
    const definition = (Object.hasOwn(tools, toolName) ? tools[toolName] : undefined) as Tool<unknown, unknown, undefined> | undefined;
    const execution = { toolCallId, messages: [], abortSignal: stopping.signal, context: undefined };
    let output: unknown;
    let display: ReturnType<typeof toolDisplayValue>;
    let modelOutput: ToolResultOutput;
    let isError = false;
    try {
      if (!isExecutableTool(definition) || definition.contextSchema) throw new Error("This tool is unavailable.");
      const input = await toolValue(part.input, definition.inputSchema);
      const requiresApproval = typeof definition.needsApproval === "function" ? await definition.needsApproval(input, execution) : definition.needsApproval;
      if (log.ended) return;
      const approved = !requiresApproval || await askToRun(toolCallId);
      if (log.ended) return;
      if (approved) {
        for await (const result of executeTool({ tool: definition, input, options: execution })) {
          if (log.ended) return;
          if (result.type === "preliminary") take({ type: "tool-result", toolCallId, toolName, result: toolDisplayValue(result.output), preliminary: true });
          else output = definition.outputSchema ? await toolValue(result.output, definition.outputSchema) : result.output;
        }
        display = toolDisplayValue(output);
        modelOutput = await createToolModelOutput({ toolCallId, input, output, tool: definition, errorMode: "none" });
      } else {
        output = display = "Denied by the user.";
        isError = true;
        modelOutput = { type: "execution-denied", reason: "Denied by the user." };
      }
    } catch (error) {
      const message = messageOf(error);
      output = display = message;
      isError = true;
      modelOutput = { type: "error-text", value: message };
    }
    if (log.ended) return;
    take({ type: "tool-result", toolCallId, toolName, result: display, isError });
    await started.submitToolResult({ toolCallId, output, isError, toolResult: { type: "tool-result", toolCallId, toolName, output: modelOutput } });
  }

  function requestApproval({ approvalId, toolCallId, providerMetadata }: Extract<HarnessV1StreamPart, { type: "tool-approval-request" }>, resolve?: (allowed: boolean) => void) {
    if (asked.has(approvalId)) return;
    const builtIn = !resolve && chunks.providerExecuted(toolCallId) !== false;
    const approval = approvalOf(builtIn ? providerMetadata?.koi?.approval : undefined, builtIn && harness.supportsSessionApprovals === true);
    const reason = providerMetadata?.koi?.approvalReason;
    asked.set(approvalId, { toolCallId, approval, resolve });
    log.push({ type: "tool-approval-request", approvalId, toolCallId, approvalDescriptor: approval, reason: typeof reason === "string" ? reason : undefined });
  }

  function askToRun(toolCallId: string) {
    const answer = deferred<boolean>();
    requestApproval({ type: "tool-approval-request", approvalId: generateId(), toolCallId }, answer.resolve);
    return answer.promise;
  }

  // One message id for every reader, replaying or live.
  log.push({ type: "start", messageId: generateId(), messageMetadata: known({ harness: harnessId, model, requestedModel: model, effort, permissionMode }) });
  const control: Promise<PromptControl | undefined> = (async () => {
    const input = await prompt(stopping.signal);
    const specs = await toolSpecs(tools);
    if (stopping.signal.aborted) return undefined;
    const session = opened = await open();
    if (permissionMode) await session.setPermissionMode(permissionMode);
    if (stopping.signal.aborted) return undefined;
    onPrompt(model);
    return session.doPromptTurn({ prompt: input, model, effort, options, tools: specs, skills: [], abortSignal: stopping.signal, emit: (part) => repair(part).forEach(take) });
  })();
  control
    .then((started) => started?.done)
    .then(
      () => ((done = true), end()),
      // A failed harness may still run: it is told to stop all the same.
      fail,
    );
  const controlled = control.catch(() => undefined);

  return {
    get running() {
      return !log.ended;
    },
    read: log.read,
    stop: () => end({ type: "abort" }),
    async approve(approvalId: string, decision: ApprovalDecision) {
      const request = asked.get(approvalId);
      if (!request || log.ended || !request.approval.decisions.includes(decision)) return;
      asked.delete(approvalId);
      const { toolCallId, resolve } = request;
      const approved = decision !== "deny";
      if (!approved) denied.add(toolCallId);
      log.push({ type: "tool-approval-response", approvalId, approved, providerExecuted: chunks.providerExecuted(toolCallId) });
      if (resolve) return resolve(approved);
      const started = await controlled;
      if (!log.ended) await started?.submitToolApproval({ approvalId, approved, session: decision === "allow-session" });
    },
    async steer(text: string, settled?: (delivered: boolean) => void) {
      const started = await controlled;
      if (!started?.submitUserMessage || log.ended) return false;
      const id = generateId();
      log.push({ type: "data-steer", id, data: { text } });
      const join = () => {
        log.push({ type: "steering-message", id, parts: [{ type: "text", text }] });
        settled?.(true);
      };
      // A refused steer stays a data part. The queue waits for confirmation without blocking Stop.
      void Promise.resolve(started.submitUserMessage(text)).then(join, () => settled?.(false));
      return true;
    },
  };
}

/** A turn's chunks, kept while it runs: each `read` gets them from the start, then live, until `close`. A closed log keeps nothing. */
function replayLog() {
  let chunks: AgentChunk[] = [];
  let ended = false;
  const waiting = new Set<() => void>();
  const notify = () => {
    for (const wake of waiting) wake();
    waiting.clear();
  };
  return {
    get ended() {
      return ended;
    },
    push(chunk: AgentChunk) {
      if (ended) return;
      chunks.push(chunk);
      notify();
    },
    close() {
      ended = true;
      chunks = [];
      notify();
    },
    read() {
      let kept: AgentChunk[] | undefined = chunks;
      let index = 0;
      let wake: (() => void) | undefined;
      const release = () => {
        kept = undefined;
        if (wake) {
          waiting.delete(wake);
          wake();
        }
      };
      return new ReadableStream<AgentChunk>({
        async pull(controller) {
          if (kept && index >= kept.length && !ended) {
            await new Promise<void>((resolve) => { wake = resolve; waiting.add(resolve); });
            wake = undefined;
          }
          if (!kept) return;
          if (index < kept.length) controller.enqueue(kept[index++]);
          if (ended && index >= kept.length) {
            release();
            controller.close();
          }
        },
        cancel: release,
      });
    },
  };
}

function promptOf(message?: AgentMessage): HarnessV1Prompt {
  const parts = message?.parts ?? [];
  const text = parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
  const files = parts.flatMap((part) => part.type === "file" ? [promptFile(part)] : []);
  if (!files.length) return text;
  return { role: "user", content: [...(text ? [{ type: "text" as const, text }] : []), ...files] };
}

async function preparePrompt(prompt: HarnessV1Prompt, attachments: SessionHooks["attachments"]): Promise<HarnessV1Prompt> {
  if (typeof prompt === "string" || typeof prompt.content === "string" || !attachments) return prompt;
  const content = await Promise.all(prompt.content.map(async (part) => {
    if (part.type !== "file" || typeof part.data !== "string" || !part.data.startsWith("data:")) return part;
    return { ...part, data: await attachments.stage(part.data, part.filename) };
  }));
  return { ...prompt, content };
}
