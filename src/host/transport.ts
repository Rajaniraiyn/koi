// An AI SDK `ChatTransport` over a harness session. Each sent message is a `Turn`: the harness's stream parts as UI
// message chunks (./chunks), joined by approval answers and mid-turn steering. A turn's chunks are kept while it runs,
// so a late reader (`reconnectToStream`: a mirror) replays the turn, then follows it live.
import type { HarnessV1Prompt, HarnessV1StartOptions, HarnessV1StreamPart } from "@ai-sdk/harness";
import { type ChatTransport, generateId, type Tool, type ToolSet } from "ai";
import { createToolModelOutput } from "ai/internal";
import { executeTool, isExecutableTool, type ToolResultOutput } from "@ai-sdk/provider-utils";
import { approvalOf, type Approval } from "../harness/approval";
import { type ApprovalDecision, type Harness, HarnessSignInError, isQuestionEvent, isSubagentEvent, nestedParent, type PromptControl, type PromptTurnOptions, type Session, type SubagentEvent, type Unprompted } from "../harness/define";
import { idleReleaseMs, type NativeOption } from "../harness/settings";
import { deferred } from "../lib/deferred";
import { messageOf } from "../lib/errors";
import { handoffPrompt, promptFile } from "./history";
import { type Attachment, attachmentParts, type sessionAttachments } from "./attachments";
import { type EndedRun, finishOf, harnessChunks, known, outsideSteps, repairOrder, subagentRuns, type Writer } from "./chunks";
import type { QuestionReply } from "../harness/question";
import { type QuestionBook, questionBook } from "./questions";
import { toolDisplayValue, toolInput, toolSpecs, toolValue } from "./tools";
import type { AgentChunk, AgentMessage, AgentMetadata, AgentPart, Wake } from "./messages";
import { compactionWake, wakeFor, wakePrompt, wakeWith } from "./wake";

type TurnSettings = Pick<AgentMetadata, "model" | "permissionMode"> & Pick<PromptTurnOptions, "effort" | "options"> & { harnessId?: string; optionRevision?: number };
type OptionContext = { requestedModel?: string; nativeModel?: string; optionRevision?: number };

type SessionHooks = {
  /** The session's id, for what the host starts by itself (a wake) before any prompt named it. */
  id?: string;
  /** The host tools a turn offers (read each turn: a session's tools can change), and the words that go with them. */
  tools?(): ToolSet;
  instructions?(): string | undefined;
  attachments?: ReturnType<typeof sessionAttachments>;
  settings(): TurnSettings;
  /** Ms the session may sit idle before its agent's process is closed; none: never. Absent: the harness option's (`idleReleaseOption`). */
  idleMs?(): number | undefined;
  /** Whether the session has nothing running and nothing queued: no turn, and no prompt about to start one. */
  idle?(): boolean;
  onTitle(title: string): void;
  onOptions?(options: NativeOption[], context: OptionContext): void;
  onTurn(): void;
  /** The agent started a turn nobody prompted: the chat follows it (`reconnectToStream`). */
  onUnprompted?(): void;
  /** Chunks for the reply that holds `run`, a subagent run that outlived its turn (or an agent's question, by its id): patch them in. */
  onRun?(run: string, chunks: AgentChunk[]): void;
  /** Whether a subagent run is going on in the background (told when it changes). */
  onBackground?(live: boolean): void;
  /** A wake prompt carried these delegated runs' outcomes to the agent. */
  onDelivered?(runs: string[]): void;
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
  let stopUnprompted: (() => void) | undefined;
  /** The turn the agent started by itself, for the chat to follow (`reconnectToStream`). */
  let followed: ReadableStream<AgentChunk> | undefined;
  let idleRelease: ReturnType<typeof setTimeout> | undefined;
  let sessionId = hooks.id;
  /** Background runs that ended with no turn to tell the agent: the next autonomous turn is theirs (`Wake`). */
  const ended = new Map<string, EndedRun>();
  /** Delegated runs that ended with no turn to tell the agent. Nothing else wakes the agent for them, so the host always does. */
  const delegatedEnded = new Map<string, EndedRun>();
  let waking: ReturnType<typeof setTimeout> | undefined;
  /** What agents asked and nobody has answered, whichever turn it was. */
  const questions = questionBook((id, chunks) => void (chunks.length && hooks.onRun?.(id, chunks)));
  // The session's subagent runs, whichever turn started them: a run that outlives its turn goes on in the background.
  let live = false;
  const runs = subagentRuns((run, chunks) => void (chunks.length && hooks.onRun?.(run, chunks)), () => {
    // A run that is over asks nothing more.
    questions.cancel(({ parent }) => !!parent && !runs.running(parent));
    const now = runs.live();
    if (now === live) return;
    live = now;
    hooks.onBackground?.(now);
    if (!now) releaseWhenIdle();
  }, (run) => {
    // A prompted turn is told by its agent. The agent's own autonomous turn names it in its marker; with no turn, or one the
    // host started for earlier runs, it waits for the next wake.
    const waker = turn?.running ? turn.waker : undefined;
    if (turn?.running && !waker) return;
    if (waker === "agent") return turn?.amend(run);
    ended.set(run.toolCallId, run);
    wakeSoon();
  });
  const steps = outsideSteps((toolName) => !Object.hasOwn(harness.builtinTools, toolName));
  const keepWarm = () => {
    clearTimeout(idleRelease);
    idleRelease = undefined;
  };
  /** Ms the host waits after a run ends for others to end with it: they wake the agent once. */
  const wakeDelay = 25;
  /** Whether the host wakes the agent itself when a run ends: its runtime does not (`wakeOption`) and the user allowed it. */
  const wakes = () => !!harness.wakeOption && hooks.settings().options?.[harness.wakeOption] === true;
  function wakeSoon() {
    clearTimeout(waking);
    waking = delegatedEnded.size || (ended.size && wakes()) ? setTimeout(wake, wakeDelay) : undefined;
  }
  /** The runs that ended since the last wake or prompt, taken: the agent's own and the delegated ones. */
  function takeEnded() {
    const taken = [...delegatedEnded.values(), ...ended.values()];
    delegatedEnded.clear();
    ended.clear();
    hooks.onDelivered?.(taken.filter((run) => run.machine !== undefined).map((run) => run.toolCallId));
    return taken;
  }
  function closeSession() {
    keepWarm();
    const closing = session;
    session = undefined;
    stopTitle?.();
    stopTitle = undefined;
    stopOptions?.();
    stopOptions = undefined;
    stopUnprompted?.();
    stopUnprompted = undefined;
    clearTimeout(waking);
    waking = undefined;
    ended.clear();
    // What it ran in the background ends with it; delegated tasks run elsewhere and go on.
    runs.stopAll("The session closed");
    questions.cancel(() => true);
    requestedOptions = {};
    void closing?.then((opened) => opened.doDestroy(), () => {}).catch(() => {});
  }
  const open = (id: string) => {
    sessionId = id;
    if (session) return session;
    const opening = Promise.resolve(harness.doStart({ ...start, sessionId: id, resumeFrom })).then(
      (opened) => {
        if (session === opening) {
          if (!handoff) stopTitle = opened.observeTitle(hooks.onTitle);
          stopUnprompted = opened.observeUnprompted({
            part(part) {
              if (part.type === "raw" && isSubagentEvent(part.rawValue)) return runs.news(part.rawValue);
              if (part.type === "raw" && isQuestionEvent(part.rawValue)) {
                const { parent } = part.rawValue;
                return questions.ask(part.rawValue, () => parent ? runs.home(parent) : undefined, { agent: parent ? runs.name(parent) : undefined });
              }
              const parent = nestedParent(part);
              if (parent) runs.home(parent)?.(steps(part));
            },
            turn: (reason) => unprompted(opened, reason),
          });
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
  /**
   * Whether nothing needs the agent's process: no turn, no background run, no question or approval waiting, no outcome
   * or wake the agent is still to be told of, no prompt queued or about to start. What the agent could still do on its
   * own (a background run, a wake) is exactly what is checked here, so a closed process loses none of it.
   */
  const unneeded = () => !turn?.running && !live && !(ended.size && wakes()) && !delegatedEnded.size && waking === undefined && !questions.pending() && hooks.idle?.() !== false;
  /**
   * The agent's process is closed once the session has been idle for the grace (`idleReleaseOption`), at once with `now`.
   * Whatever ends a need (a turn, a run, an answer, a wake) asks again. The next prompt starts the process again, from the
   * agent's native continuation: the settings, queue and transcript are the host's, and ride along with every turn.
   */
  function releaseWhenIdle(now = false) {
    const grace = hooks.idleMs ? hooks.idleMs() : idleReleaseMs(hooks.settings().options);
    if (grace === undefined || !session || !unneeded()) return;
    if (now) return void (keepWarm(), release());
    if (idleRelease === undefined) idleRelease = setTimeout(() => ((idleRelease = undefined), void release()), grace);
  }
  async function release() {
    const closing = session;
    const opened = await closing?.catch(() => undefined);
    // It is needed again, or already closed (or replaced), meanwhile.
    if (!opened || session !== closing || !unneeded()) return;
    // The state at this moment: a session whose turns were stopped never took one at a finish.
    const state = opened.resumeState?.();
    if (state) {
      resumeFrom = state;
      hooks.onResumeState?.(state);
    }
    if (!resumeFrom) return;
    closeSession();
  }
  /** What every turn takes, whoever starts it. */
  const shared = () => ({
    harness, runs, steps, questions, attachments: hooks.attachments,
    onFinish(opened: Session | undefined) {
      if (handoff) stopTitle = opened?.observeTitle(hooks.onTitle);
      handoff = false;
      hooks.onAuthentication?.();
      const state = opened?.resumeState?.();
      if (state) {
        resumeFrom = state;
        hooks.onResumeState?.(state);
      }
    },
    onAuthenticationFailure: (message: string) => hooks.onAuthentication?.(message),
  });
  /** The turn `opened`'s agent starts by itself (Claude's reply to a finished background task): none while another runs. */
  function unprompted(opened: Session, reason?: "compaction"): ReturnType<Unprompted["turn"]> | undefined {
    if (turn?.running) return undefined;
    keepWarm();
    const { optionRevision: _, ...settings } = hooks.settings();
    clearTimeout(waking);
    // A compaction the host asked for says nothing to the agent of runs that ended: its marker is its own.
    const current = (turn = createTurn({ ...shared(), ...settings, source: { session: opened }, wake: reason === "compaction" ? compactionWake() : wakeFor(takeEnded()), onPrompt: () => {}, startedAt: Date.now() }));
    follow(current);
    return { emit: current.emit, abortSignal: current.signal, drive: current.drive };
  }
  /** The chat follows `current`, a turn nobody prompted. Read from its start now: its agent may be through before the chat has loaded and attached. */
  function follow(current: Turn) {
    followed = current.read();
    hooks.onTurn();
    hooks.onUnprompted?.();
  }
  /**
   * Starts the turn that tells the agent which background runs ended, for a runtime that would not wake itself. It waits
   * while anything runs or is queued (a prompt of the user's takes its place, and the runs with it): one turn at a time,
   * the runs that end meanwhile are the next wake's.
   */
  function wake() {
    waking = undefined;
    if (turn?.running || !sessionId || !(delegatedEnded.size || (ended.size && wakes())) || hooks.idle?.() === false) return;
    keepWarm();
    const id = sessionId;
    const woken = takeEnded();
    const { optionRevision, ...settings } = hooks.settings();
    const current = (turn = createTurn({
      ...shared(),
      tools: harness.supportsHostTools ? hooks.tools?.() : undefined,
      instructions: harness.supportsHostTools ? hooks.instructions?.() : undefined,
      source: { open: () => open(id), prompt: async () => wakePrompt(woken) },
      onPrompt: (requestedModel) => { requestedOptions = { requestedModel, optionRevision }; },
      ...settings,
      wake: wakeFor(woken),
      startedAt: Date.now(),
    }));
    follow(current);
  }
  return {
    resumeStreamIsReplay: true,
    async sendMessages({ chatId, messages, abortSignal }) {
      keepWarm();
      // The user's prompt wins: what ended meanwhile is no wake of its own now.
      clearTimeout(waking);
      ended.clear();
      // A delegated outcome is not lost to a prompt: the agent still has not had it, and is woken for it after this turn.
      const prompt = messages.at(-1);
      turn?.stop();
      const previous = handoff ? messages.slice(0, -1) : undefined;
      if (handoff && attempted) closeSession();
      attempted = handoff;
      const { optionRevision, ...settings } = hooks.settings();
      const current = (turn = createTurn({
        ...shared(),
        tools: harness.supportsHostTools ? hooks.tools?.() : undefined,
        instructions: harness.supportsHostTools ? hooks.instructions?.() : undefined,
        source: {
          open: () => open(chatId),
          prompt: async (signal) => {
            if (hooks.beforeSend) await hooks.beforeSend();
            signal.throwIfAborted();
            const next = promptOf(prompt?.parts ?? []);
            const input = previous ? await handoffPrompt(previous, next, hooks.olderHistory?.(signal)) : next;
            signal.throwIfAborted();
            return preparePrompt(input, hooks.attachments);
          },
        },
        onPrompt: (requestedModel) => { requestedOptions = { requestedModel, optionRevision }; },
        ...settings,
        startedAt: prompt?.metadata?.createdAt ?? Date.now(),
      }));
      abortSignal?.addEventListener("abort", current.stop, { once: true });
      hooks.onTurn();
      return current.read();
    },
    // The host's own chat resumes only the turn its agent started by itself: stopping the chat stops that turn.
    reconnectToStream: async ({ abortSignal }) => {
      const stream = followed ?? replay();
      followed = undefined;
      if (stream) abortSignal?.addEventListener("abort", () => turn?.stop(), { once: true });
      return stream;
    },
    replay,
    running,
    /** Whether a subagent run goes on in the background: the session's runtime must stay. */
    background: () => live,
    /** Writes a delegated run's record: to the open turn's reply, else onto the reply that holds it. */
    reportRun: (event: SubagentEvent) => (turn?.running ? turn.change(event) : runs.news(event)),
    /** A delegated task ended: the agent is woken to it once the turn it may be in is over, unless it has read it by then. */
    delegatedEnded(run: EndedRun) {
      delegatedEnded.set(run.toolCallId, run);
      if (!turn?.running) wakeSoon();
    },
    /** The agent has this delegated task's outcome. */
    acknowledge(run: string) {
      if (delegatedEnded.delete(run)) releaseWhenIdle();
    },
    /** Closes the agent's process now if nothing needs it (a delegated child whose outcome its parent has). */
    releaseNow: () => releaseWhenIdle(true),
    /** Whether the agent's process is open. */
    get open() {
      return session !== undefined;
    },
    releaseTurn() {
      if (turn?.running) return;
      turn = undefined;
      // Runs that ended while a turn ran its own way wake the agent once it is through.
      wakeSoon();
      releaseWhenIdle();
    },
    approve: async (approvalId: string, decision: ApprovalDecision) => turn?.approve(approvalId, decision),
    /** The user's reply to an agent's question: the first that fits wins; none to a request that is over. */
    answerQuestion: async (requestId: string, reply: QuestionReply) => questions.answer(requestId, reply),
    /**
     * Adds `text` and `files` to the running turn; false when none runs or its agent takes no message mid-turn. It waits
     * as a `data-steer` part until the agent takes it in, then joins the reply as a `steering-message` with the same id.
     */
    steer: async (text: string, files: Attachment[] = [], settled?: (delivered: boolean) => void) => (await turn?.steer(text, files, settled)) ?? false,
    /** The agent reads the steers it holds at once, with its turn going on (`PromptControl.deliverNow`): false when it cannot. */
    canDeliverNow: async () => (await turn?.canDeliverNow()) ?? false,
    deliverNow: async () => (await turn?.deliverNow()) ?? false,
    /** The text and files of the steer `id`, taken back to be sent as a turn of its own (`Turn.claim`). */
    claimSteer: (id: string) => turn?.claim(id),
    holdsSteer: (id: string) => turn?.holds(id) ?? false,
    /**
     * The runtime compacts the conversation, with the settings the next turn would use. The turn it makes is the agent's
     * own (`unprompted`): the chat follows it, and the session reads busy until it ends. A conversation with no native
     * history yet (restored without its resume state) has nothing to compact.
     */
    async compact(instructions?: string) {
      const id = sessionId;
      if (!id) throw new Error("The session has not started");
      if (handoff) throw new Error("There is no conversation to compact until the agent has run a turn.");
      const { optionRevision: _, ...settings } = hooks.settings();
      await (await open(id)).doCompact(instructions, { model: settings.model, effort: settings.effort, options: settings.options });
    },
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
  instructions?: string;
  /** Where a steer's files are staged for the agent, as a prompt's are. */
  attachments?: SessionHooks["attachments"];
  /** Prompted: the host opens the session and sends the prompt. Unprompted: the agent started the turn in this `session`. */
  source: { open(): Promise<Session>; prompt(signal: AbortSignal): Promise<HarnessV1Prompt> } | { session: Session };
  runs: ReturnType<typeof subagentRuns>;
  questions: QuestionBook;
  steps: ReturnType<typeof outsideSteps>;
  onFinish(session: Session | undefined): void;
  onAuthenticationFailure(message: string): void;
  onPrompt(model?: string): void;
  startedAt: number;
  /** An autonomous turn's marker, the first part of its reply. */
  wake?: Wake;
};

/**
 * One prompt's turn, which ends exactly once, however it ends (`finish`, an `error` part, the harness failing, `stop`,
 * or the harness returning without a finish): the harness is told to stop if it still runs, subagent runs are settled,
 * readers' streams close, and later parts are dropped.
 */
function createTurn({ harness, harnessId = harness.harnessId, tools = {}, instructions, attachments, source, runs: allRuns, questions, steps, model, permissionMode, effort, options, onFinish, onAuthenticationFailure, onPrompt, startedAt, wake }: TurnOptions) {
  const log = replayLog();
  const stopping = new AbortController();
  const write: Writer = (chunks) => chunks.forEach(log.push);
  const runs = allRuns.turn(write);
  const repair = repairOrder();
  const chunks = harnessChunks((toolName) => !Object.hasOwn(harness.builtinTools, toolName));
  // A denied call's error result becomes the SDK's `tool-output-denied`.
  /** Stands for this turn among the questions its agent asked. */
  const owner = {};
  const asked = new Map<string, { toolCallId: string; approval: Approval; resolve?: (allowed: boolean) => void }>();
  const denied = new Set<string>();
  const doing = new Set<string>();
  /** Steers the agent has not read yet, by id: `queued` ones came from the queue, whose row decides their fate. */
  const unread = new Map<string, { text: string; files: Attachment[]; queued: boolean }>();
  /** The harness is through with the turn, so it needs no telling to stop. */
  let done = false;
  let reported: string | undefined;
  let opened = "session" in source ? source.session : undefined;

  function fail(error: unknown) {
    if (!log.ended && error instanceof HarnessSignInError) onAuthenticationFailure(error.message);
    end({ type: "error", errorText: messageOf(error) });
  }

  function end(last?: AgentChunk, finished = false) {
    if (log.ended) return;
    questions.cancel((request) => request.owner === owner);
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
        if (isQuestionEvent(part.rawValue)) {
          const { parent } = part.rawValue;
          return questions.ask(part.rawValue, () => (parent && allRuns.home(parent)) || (log.ended ? undefined : write), { owner: parent ? undefined : owner, agent: parent ? allRuns.name(parent) : undefined });
        }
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
    // A step of a run that outlived its own turn goes on its reply, not this one's.
    const parent = nestedParent(part);
    const home = parent && allRuns.home(parent, write);
    if (home) return home(steps(part));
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
    // The AI SDK types a `ToolSet`'s context as `never`; the host's tools take none (one that asks for a context is refused below).
    const definition = (Object.hasOwn(tools, toolName) ? tools[toolName] : undefined) as Tool<unknown, unknown, undefined> | undefined;
    const execution = { toolCallId, messages: [], abortSignal: stopping.signal, context: undefined };
    let output: unknown;
    let display: ReturnType<typeof toolDisplayValue>;
    let modelOutput: ToolResultOutput;
    let isError = false;
    try {
      if (!isExecutableTool(definition) || definition.contextSchema) throw new Error("This tool is unavailable.");
      const input = await toolInput(toolName, part.input, definition.inputSchema);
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
  // The marker leads the reply; the same id replaces it in place as more runs end during an autonomous turn.
  let marker = wake;
  if (marker) log.push({ type: "data-wake", id: "wake", data: marker });
  const emit = (part: HarnessV1StreamPart) => repair(part).forEach(take);
  // An unprompted turn is driven by its agent, which hands over its control (`drive`) as a prompt's turn returns it.
  const driven = deferred<PromptControl>();
  const control: Promise<PromptControl | undefined> = "session" in source ? driven.promise : (async () => {
    const input = await source.prompt(stopping.signal);
    const specs = await toolSpecs(tools);
    if (stopping.signal.aborted) return undefined;
    const session = opened = await source.open();
    if (permissionMode) await session.setPermissionMode(permissionMode);
    if (stopping.signal.aborted) return undefined;
    onPrompt(model);
    return session.doPromptTurn({ prompt: input, instructions: specs.length ? instructions : undefined, model, effort, options, tools: specs, skills: [], abortSignal: stopping.signal, emit });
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
    /** A delegated run's record, written to this turn's reply. */
    change: (event: SubagentEvent) => runs.change(event),
    /** Where an unprompted turn's agent reports, and its abort signal. */
    emit,
    /** Who woke the agent: itself (its own turn), or the host (a turn it started); none: a prompted turn. */
    waker: wake ? ("session" in source ? "agent" : "host") : undefined,
    /** A background run ended while the agent's own turn ran: its marker names it too. */
    amend(run: EndedRun) {
      if (!marker || log.ended) return;
      marker = wakeWith(marker, run);
      log.push({ type: "data-wake", id: "wake", data: marker });
    },
    signal: stopping.signal,
    drive: driven.resolve,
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
    async steer(text: string, files: Attachment[], settled?: (delivered: boolean) => void) {
      const started = await controlled;
      if (!started?.submitUserMessage || log.ended) return false;
      const shown = attachmentParts(files);
      const parts = [...shown, ...(text || !files.length ? [{ type: "text" as const, text }] : [])];
      // Files are staged for the agent as a prompt's are; text alone goes as a string.
      const message = await preparePrompt(promptOf(parts), attachments);
      if (log.ended) return false;
      const id = generateId();
      unread.set(id, { text, files, queued: !!settled });
      log.push({ type: "data-steer", id, data: files.length ? { text, files: shown } : { text } });
      const join = () => {
        // One the user sent on its own meanwhile (`claim`) is not delivered here.
        if (!unread.delete(id)) return;
        // Taken in, its files are the steering message's: the waiting part lets go of its copy.
        if (files.length) log.push({ type: "data-steer", id, data: { text } });
        log.push({ type: "steering-message", id, parts });
        settled?.(true);
      };
      // A refused steer stays a data part (an adapter that cannot read a file throws). The queue waits for
      // confirmation without blocking Stop.
      void new Promise<void>((resolve, reject) => void Promise.resolve(started.submitUserMessage?.(message)).then(resolve, reject)).then(join, () => (unread.delete(id), settled?.(false)));
      return true;
    },
    /** Whether the agent has not read the steer `id` yet. */
    holds: (id: string) => !log.ended && unread.has(id),
    /** Whether the agent has a way to read its held steers at once (`PromptControl.deliverNow`). */
    async canDeliverNow() {
      return !log.ended && !!(await controlled)?.deliverNow;
    },
    /** Has the agent read the steers it holds now, the turn going on; false when it cannot. */
    async deliverNow() {
      const started = await controlled;
      if (!started?.deliverNow || log.ended) return false;
      await started.deliverNow();
      return true;
    },
    /**
     * Takes the steer `id` back, to be sent as a turn of its own: its text and files while the agent has not read it (the
     * host marks the part that showed it waiting `sent`, once the turn is stopped). None for one read, refused or not a
     * steer of the user's alone: a queued prompt's steer has its row, which decides.
     */
    claim(id: string) {
      const held = unread.get(id);
      if (!held || held.queued || log.ended) return undefined;
      unread.delete(id);
      return { text: held.text, files: held.files };
    },
  };
}

/**
 * The chunk at `from` and the index after what it took: a word's delta with the deltas of the same text that follow it
 * already in the log, as one. A reader that fell behind (a device catching up on a long turn, or replaying it) takes what
 * it missed in a few chunks, never one per word; a reader keeping up takes each as it comes.
 */
function joined(chunks: readonly AgentChunk[], from: number): [AgentChunk, number] {
  const first = chunks[from];
  if (first.type !== "text-delta" && first.type !== "reasoning-delta") return [first, from + 1];
  let delta = first.delta;
  let last = first;
  let at = from + 1;
  for (let next = chunks[at]; next?.type === first.type && next.id === first.id; next = chunks[++at]) {
    delta += next.delta;
    last = next;
  }
  // The last delta's metadata, as the SDK keeps the latest it is given.
  return at === from + 1 ? [first, at] : [{ ...last, delta }, at];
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
          if (index < kept.length) {
            const [chunk, next] = joined(kept, index);
            index = next;
            controller.enqueue(chunk);
          }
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

function promptOf(parts: readonly AgentPart[]): HarnessV1Prompt {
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
