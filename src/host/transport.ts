// An AI SDK `ChatTransport` over a harness session. Each sent message is a `Turn`: the harness's stream parts as UI
// message chunks (./chunks), joined by approval answers and mid-turn steering. A turn's chunks are kept while it runs,
// so a late reader (`reconnectToStream`: a mirror) replays the turn, then follows it live.
import type { HarnessV1Prompt, HarnessV1StartOptions, HarnessV1StreamPart } from "@ai-sdk/harness";
import { type ChatTransport, generateId } from "ai";
import { type ApprovalDecision, type Harness, isSubagentEvent, type PromptControl, type PromptTurnOptions, type Session } from "../harness/define";
import type { NativeOption } from "../harness/settings";
import { deferred } from "../lib/deferred";
import { messageOf } from "../lib/errors";
import { handoffPrompt, portableHistory, promptFile } from "./history";
import type { sessionAttachments } from "./attachments";
import { finishOf, known, repairOrder, subagentRuns, toChunks } from "./chunks";
import type { AgentChunk, AgentMessage, AgentMetadata } from "./messages";

type TurnSettings = Pick<AgentMetadata, "model" | "permissionMode"> & Pick<PromptTurnOptions, "effort" | "options"> & { harnessId?: string };

type SessionHooks = {
  attachments?: ReturnType<typeof sessionAttachments>;
  settings(): TurnSettings;
  onTitle(title: string): void;
  onOptions?(options: NativeOption[]): void;
  onTurn(): void;
};

/** The transport of one session; the host also drives the running turn through it (`steer`, `approve`, `replay`). */
export function harnessTransport(harness: Harness, start: Omit<HarnessV1StartOptions, "sessionId">, hooks: SessionHooks) {
  let session: Promise<Session> | undefined;
  let turn: Turn | undefined;
  let handoff = false;
  let attempted = false;
  let stopOptions: (() => void) | undefined;
  let stopTitle: (() => void) | undefined;
  function closeSession() {
    const closing = session;
    session = undefined;
    stopTitle?.();
    stopTitle = undefined;
    stopOptions?.();
    stopOptions = undefined;
    void closing?.then((opened) => opened.doDestroy(), () => {}).catch(() => {});
  }
  const open = (sessionId: string) => {
    if (session) return session;
    const opening = Promise.resolve(harness.doStart({ ...start, sessionId })).then(
      (opened) => {
        if (session === opening) {
          if (!handoff) stopTitle = opened.observeTitle(hooks.onTitle);
          if (hooks.onOptions) stopOptions = opened.observeOptions?.(hooks.onOptions);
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
      const prompt = messages.at(-1);
      turn?.stop();
      const context = handoff ? portableHistory(messages.slice(0, -1)) : undefined;
      if (handoff && attempted) closeSession();
      attempted = handoff;
      const current = (turn = createTurn({
        harness,
        open: () => open(chatId),
        prompt: () => preparePrompt(handoff && context?.length ? handoffPrompt(context, promptOf(prompt)) : promptOf(prompt), hooks.attachments),
        onFinish: () => { handoff = false; },
        ...hooks.settings(),
        startedAt: prompt?.metadata?.createdAt ?? Date.now(),
      }));
      abortSignal?.addEventListener("abort", current.stop, { once: true });
      hooks.onTurn();
      return current.read();
    },
    reconnectToStream: async () => replay(),
    replay,
    running,
    approve: async (approvalId: string, decision: ApprovalDecision) => turn?.approve(approvalId, decision),
    /**
     * Adds `text` to the running turn; false when none runs or its agent takes no message mid-turn. It waits as a
     * `data-steer` part until the agent takes it in, then joins the reply as a `steering-message` with the same id.
     */
    steer: async (text: string) => (await turn?.steer(text)) ?? false,
    setPermissionMode: async (mode: string) => session?.then((opened) => opened.setPermissionMode(mode), () => {}),
    changeHarness(next: Harness, started: boolean) {
      closeSession();
      harness = next;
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
  open(): Promise<Session>;
  prompt(): Promise<HarnessV1Prompt>;
  onFinish(): void;
  startedAt: number;
};

/**
 * One prompt's turn, which ends exactly once, however it ends (`finish`, an `error` part, the harness failing, `stop`,
 * or the harness returning without a finish): the harness is told to stop if it still runs, subagent runs are settled,
 * readers' streams close, and later parts are dropped.
 */
function createTurn({ harness, harnessId = harness.harnessId, open, prompt, model, permissionMode, effort, options, onFinish, startedAt }: TurnOptions) {
  const log = replayLog();
  const stopping = new AbortController();
  const runs = subagentRuns(log.push);
  const repair = repairOrder();
  const dynamic = (toolName: string) => !(toolName in harness.builtinTools);
  // A denied call's error result becomes the SDK's `tool-output-denied`.
  const asked = new Map<string, string>();
  const denied = new Set<string>();
  /** The harness is through with the turn, so it needs no telling to stop. */
  let done = false;
  let reported: string | undefined;

  function end(last?: AgentChunk, finished = false) {
    if (log.ended) return;
    runs.settle(finished);
    if (last) log.push(last);
    log.close();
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
        asked.set(part.approvalId, part.toolCallId);
        break;
      case "tool-result":
        if (part.isError && denied.delete(part.toolCallId)) return log.push({ type: "tool-output-denied", toolCallId: part.toolCallId });
        break;
      // The AI SDK ends a reply at its first error.
      case "error":
        return end({ type: "error", errorText: messageOf(part.error) });
      case "finish":
        done = true;
        if (part.finishReason.unified === "stop" || part.finishReason.unified === "length") onFinish();
        return end(finishOf(part, { model: reported ?? model, reportedModel: reported, durationMs: Date.now() - startedAt }), part.finishReason.unified === "stop");
    }
    toChunks(part, dynamic).forEach(log.push);
  };

  // One message id for every reader, replaying or live.
  log.push({ type: "start", messageId: generateId(), messageMetadata: known({ harness: harnessId, model, requestedModel: model, effort, permissionMode }) });
  const control: Promise<PromptControl | undefined> = (async () => {
    const input = await prompt();
    if (stopping.signal.aborted) return undefined;
    const session = await open();
    if (permissionMode) await session.setPermissionMode(permissionMode);
    if (stopping.signal.aborted) return undefined;
    return session.doPromptTurn({ prompt: input, model, effort, options, tools: [], skills: [], abortSignal: stopping.signal, emit: (part) => repair(part).forEach(take) });
  })();
  control
    .then((started) => started?.done)
    .then(
      () => ((done = true), end()),
      // A failed harness may still run: it is told to stop all the same.
      (error) => end({ type: "error", errorText: messageOf(error) }),
    );
  const controlled = control.catch(() => undefined);

  return {
    get running() {
      return !log.ended;
    },
    read: log.read,
    stop: () => end({ type: "abort" }),
    async approve(approvalId: string, decision: ApprovalDecision) {
      const approved = decision !== "deny";
      const call = asked.get(approvalId);
      asked.delete(approvalId);
      if (!approved && call) denied.add(call);
      log.push({ type: "tool-approval-response", approvalId, approved, providerExecuted: true });
      await (await controlled)?.submitToolApproval({ approvalId, approved, session: decision === "allow-session" });
    },
    async steer(text: string) {
      const started = await controlled;
      if (!started?.submitUserMessage || log.ended) return false;
      const id = generateId();
      log.push({ type: "data-steer", id, data: { text } });
      const join = () => log.push({ type: "steering-message", id, parts: [{ type: "text", text }] });
      // Refused, or the turn ends first: it stays a `data-steer`, shown as not delivered.
      void Promise.resolve(started.submitUserMessage(text)).then(join, () => {});
      return true;
    },
  };
}

/** A turn's chunks, kept while it runs: each `read` gets them from the start, then live, until `close`. A closed log keeps nothing. */
function replayLog() {
  let chunks: AgentChunk[] = [];
  let ended = false;
  let changed = deferred<void>();
  const notify = () => {
    changed.resolve();
    changed = deferred<void>();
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
      const kept = chunks;
      let index = 0;
      return new ReadableStream<AgentChunk>({
        async pull(controller) {
          while (index >= kept.length && !ended) await changed.promise;
          while (index < kept.length) controller.enqueue(kept[index++]);
          if (ended) controller.close();
        },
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
