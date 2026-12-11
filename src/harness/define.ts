import {
  type HarnessV1,
  HarnessCapabilityUnsupportedError,
  type HarnessV1CallWarning,
  type HarnessV1Prompt,
  type HarnessV1PromptControl,
  type HarnessV1PromptTurnOptions,
  type HarnessV1Session,
  type HarnessV1StartOptions,
  type HarnessV1StreamPart,
} from "@ai-sdk/harness";
import type { ToolSet } from "ai";
import { type Effort, type HarnessOption, type HarnessOptions, idleReleaseOption, type NativeOption } from "./settings";
import type { JSONObject, JSONValue, LanguageModelV4FinishReason, LanguageModelV4Usage } from "@ai-sdk/provider";
import type { SandboxSession } from "./sandbox";
import type { z } from "zod";
import { nested, type Subagent } from "./subagent";
import { deferred } from "../lib/deferred";
import { cancelled, type Question, type QuestionReply } from "./question";
import type { Access } from "./access";

export type Emit = (part: HarnessV1StreamPart) => void;

export const modelInputModalities = ["text", "image", "audio"] as const;
export type ModelInputModality = (typeof modelInputModalities)[number];

/** A model a harness offers, for a picker; its `id` is what a turn's `model` takes. */
export type HarnessModel = {
  id: string;
  label: string;
  /** An optional display group from the runtime, independent of the model id. */
  group?: string;
  description?: string;
  isDefault?: boolean;
  effortLevels?: Effort[];
  /** Native input capabilities, when the provider declares them. */
  inputModalities?: ModelInputModality[];
  /** ACP declares prompt media for a session, so a row's capabilities need that qualification. */
  inputModalityScope?: "session";
};

/** A permission mode as the agent names it: `id` is the agent's own, passed through. `isDefault` is the starting mode. */
export type PermissionMode<Id extends string = string> = { id: Id; label: string; description: string; icon?: string; dangerous?: boolean; isDefault?: boolean; /** Its rung of the access ladder (`access.ts`), for capping a delegated task; none: asks before changes. */ access?: Access; /** An ACP agent's mode the rung table does not know: read as `approval-required`. */ unmapped?: true };

/** A command the composer offers after `/`: Claude Code's slash commands and subagents, Codex's skills. */
export type SlashCommand = { name: string; description?: string; argumentHint?: string; kind: "command" | "skill" | "agent" | "builtin" };

/** A user's answer to a tool approval: this call only, every like call this session, or no. */
export type ApprovalDecision = "allow" | "allow-session" | "deny";
export const approvalDecisions = ["allow", "allow-session", "deny"] as const satisfies ApprovalDecision[];

/** Whether an agent's CLI is on this machine and signed in; `message` says what to do when it is not. */
export type Health = { installed: boolean; version?: string; signedIn?: boolean; message: string };

/** The native provider rejected the harness's credentials. */
export class HarnessSignInError extends Error {}

/**
 * A turn's control; approvals also take a `session` scope. `submitUserMessage` (steering) resolves once the agent
 * has taken the message into the turn, and never if it does not.
 */
export type PromptControl = Omit<HarnessV1PromptControl, "submitUserMessage"> & {
  /**
   * A message for the running turn, as a prompt is: plain text, or text with files (the host sends a string when there
   * are none). A property, so an adapter that took text alone would not type-check here.
   */
  submitUserMessage?: (message: HarnessV1Prompt) => PromiseLike<void>;
  submitToolApproval(input: { approvalId: string; approved: boolean; reason?: string; session?: boolean }): PromiseLike<void>;
  /**
   * The runtime's own way to read the steers it holds unread at once, instead of at its next step, with the turn going on
   * (Claude Code). Absent: the runtime has none, and the host stops the turn and sends the message as a turn of its own.
   */
  deliverNow?(): PromiseLike<void>;
};

export type PromptTurnOptions = HarnessV1PromptTurnOptions & {
  effort?: Effort;
  options?: HarnessOptions;
};

/** What the next turn would run with, for a compaction that is not one of the user's turns. */
export type CompactSettings = Pick<PromptTurnOptions, "model" | "effort" | "options">;

/** A session that can change its permission mode while it runs. */
export type Session = Omit<HarnessV1Session, "doPromptTurn" | "doCompact"> & {
  doPromptTurn(options: PromptTurnOptions): PromiseLike<PromptControl>;
  /**
   * The runtime's own compaction, with the model and options the next turn would use. The turn it makes is the agent's
   * own, opened with the host (`Unprompted.turn("compaction")`): the chat follows it.
   */
  doCompact(instructions?: string, settings?: CompactSettings): PromiseLike<void>;
  /** The adapter's native continuation state without stopping its running session. */
  resumeState?(): NonNullable<HarnessV1StartOptions["resumeFrom"]>;
  /** One of the harness's `permissionModes` ids (others are ignored): at once where the runtime allows it (Claude), else from the next turn (Codex). */
  setPermissionMode(mode: string): PromiseLike<void>;
  /** Calls `listener` with the agent's title for the session when it names or renames it (the latest at once); returns the unsubscribe. */
  observeOptions?(listener: (options: NativeOption[], model?: string) => void): () => void;
  observeTitle(listener: (title: string) => void): () => void;
  /** Takes the news the agent has with no turn open (`Unprompted`); one observer at a time. Returns the unsubscribe. */
  observeUnprompted(observer: Unprompted): () => void;
};

/** Where a question belongs: `parent`, the call of the subagent run that asks; `signal` ends the wait when it aborts (the agent withdrew it). */
export type AskOptions = { parent?: string; signal?: AbortSignal };
/** Asks the user `questions` and waits for the reply: cancelled where nobody can be asked (no turn is open, the turn ended, the signal aborted). */
export type Ask = (questions: readonly Question[], options?: AskOptions) => Promise<QuestionReply>;

/**
 * An agent's question as it reaches the host, in a `raw` part (`HarnessV1` has no part for it): the host shows it as a
 * `data-question` part and calls `reply` once with the user's answer; `settled` resolves when the agent stops waiting
 * for any reason, so the host can drop the request.
 */
export type QuestionEvent = {
  type: "koi-question";
  id: string;
  questions: Question[];
  parent?: string;
  reply(reply: QuestionReply): void;
  settled: Promise<QuestionReply>;
};

export const isQuestionEvent = (value: unknown): value is QuestionEvent =>
  typeof value === "object" && value !== null && "type" in value && value.type === "koi-question" && "id" in value && typeof value.id === "string";

/** The `ask` of whoever `send`s parts: it fails (`send` returns false) where nobody takes them. `cancelAll` ends every wait. */
export function questioner(send: (part: HarnessV1StreamPart) => boolean) {
  const waiting = new Set<() => void>();
  const ask: Ask = (questions, { parent, signal } = {}) => {
    if (signal?.aborted) return Promise.resolve(cancelled);
    const { promise, resolve } = deferred<QuestionReply>();
    const cancel = () => resolve(cancelled);
    const event: QuestionEvent = { type: "koi-question", id: crypto.randomUUID(), questions: [...questions], parent, reply: resolve, settled: promise };
    if (!send({ type: "raw", rawValue: event })) return Promise.resolve(cancelled);
    waiting.add(cancel);
    signal?.addEventListener("abort", cancel, { once: true });
    void promise.then(() => (waiting.delete(cancel), signal?.removeEventListener("abort", cancel)));
    return promise;
  };
  return { ask, cancelAll: () => [...waiting].forEach((cancel) => cancel()) };
}

/**
 * What an agent reports on its own, with no turn open: a run that outlived its turn (a background subagent) going on,
 * and the turn the agent starts by itself (Claude's reply to a finished background task). The host takes both.
 */
export type Unprompted = {
  /** A part of a run that goes on after its turn: kept on that run's reply. Other parts are dropped. */
  part: Emit;
  /**
   * The agent started a turn nobody prompted: the host opens it as a turn of its own. Its parts go to `emit`, `abortSignal`
   * aborts when the host stops it, and `drive` hands the host the turn's control, as a prompted turn returns it. None
   * when the host takes no such turn (none observes, or another turn is running): the agent drops what it says.
   * `compaction`: the runtime is compacting on request, not the agent continuing on its own.
   */
  turn(reason?: "compaction"): UnpromptedTurn | undefined;
};
export type UnpromptedTurn = Pick<HarnessV1PromptTurnOptions, "emit" | "abortSignal"> & { drive(control: PromptControl): void };

type SessionEvents = {
  /** Asks the user for a subagent run that outlived its turn (`AskOptions.parent`): cancelled while no host observes. */
  ask: Ask;
  /** Where the agent reports with no turn open; its parts and turns are dropped while no host observes. */
  unprompted: Unprompted;
  /** The runtime model, where known, identifies which selection these controls are for. */
  options(options: NativeOption[], model?: string): void;
  /** The agent's own title for the session (e.g. Codex's `thread/name/updated`). */
  title(title: string): void;
};

type Adapter<MODE extends string = string, STATE extends JSONObject = JSONObject> = {
  promptTurn(options: PromptTurnOptions): PromiseLike<PromptControl>;
  /** Absent: the adapter runs every turn the same way. */
  setPermissionMode?(mode: MODE): PromiseLike<void> | void;
  /** What resuming this session needs; it becomes the resume state's `data`. */
  state(): STATE;
  close(): void;
  compact?(instructions?: string, settings?: CompactSettings): PromiseLike<void>;
};

/**
 * What a harness says of its conversation's context. Nothing here names a provider: a harness that declares no
 * `promptCache` has no cache that goes stale, and one that cannot `compact` is offered no compaction.
 */
export type HarnessContext = {
  /** The runtime compacts its conversation on request (`Session.doCompact`). */
  compact?: true;
  /**
   * Reads what a finished reply's `harnessMetadata` for this harness says of its prompt cache: how long the provider keeps
   * the cached prompt after that reply (`ttlMs`) and the tokens a cold request re-sends (`tokens`). None when that reply
   * does not say (the cache's life is unknown for it): the host then suggests nothing.
   */
  promptCache?(finish: JSONObject): { ttlMs: number; tokens: number } | undefined;
  /**
   * Reads how much of the model's context window the conversation fills after a finished reply (its `harnessMetadata`
   * for this harness): the tokens its last request to the model held (`tokens`) and the window's size where the agent
   * says it (`window`). None when that reply does not say.
   */
  window?(finish: JSONObject): { tokens: number; window?: number } | undefined;
};

/** A `HarnessV1` that also lists models, permission modes and commands, and reports its CLI's health. */
export type Harness<TOOLS extends ToolSet = ToolSet> = Omit<HarnessV1<TOOLS>, "doStart"> & {
  doStart(options: HarnessV1StartOptions): PromiseLike<Session>;
  readonly options?: readonly HarnessOption[];
  readonly supportsEffort?: boolean;
  /** The adapter registers host tools and can deliver their results in the active native turn. */
  readonly supportsHostTools?: boolean;
  readonly supportsSessionApprovals?: boolean;
  /** The user may interrupt a running turn to send a message at once: through the turn's `deliverNow` where it has one, else by stopping the turn (every adapter interrupts the agent when its turn is aborted) and sending a turn of its own. */
  readonly interrupts?: boolean;
  /**
   * The id of the switch option that has the host start a turn when a background run ends: the runtime does not wake its
   * agent itself (Codex), so this costs a turn the user did not ask for. None: the runtime wakes itself or has no such runs.
   */
  readonly wakeOption?: string;
  readonly context?: HarnessContext;
  discoverOptions?(sandbox: SandboxSession, workDir: string, model?: string): Promise<NativeOption[]>;
  models(sandbox: SandboxSession, workDir?: string, options?: HarnessOptions): Promise<HarnessModel[]>;
  /** The agent's own permission modes; none: it has no modes to pick. */
  permissionModes: readonly PermissionMode[];
  /** The harness's permission modes are the agent's own session modes, read from its native options per session (`access.ts`); `permissionModes` is the fallback while it advertises none. */
  nativeModes?: boolean;
  /** What a delegating agent should know before it hands this harness a task, beyond its models and permission modes (`orchestrator_capabilities` lists them as the harness's `constraints`). */
  constraints?: readonly string[];
  health(sandbox: SandboxSession, workDir?: string, options?: HarnessOptions): Promise<Health>;
  /** What the agent offers after `/` in `workDir`: nothing billed, no session needed. */
  commands(sandbox: SandboxSession, workDir: string, options?: HarnessOptions): Promise<SlashCommand[]>;
  /** Archives (or with `archived` false, unarchives) the runtime's own record of a session, from its resume state's `data`, where the runtime keeps one (Codex's `thread/archive`). */
  archive?(sandbox: SandboxSession, data: unknown, archived: boolean): Promise<void>;
};

type Features<MODE extends string, STATE extends JSONObject> = Pick<HarnessV1, "supportsBuiltinToolApprovals" | "supportsBuiltinToolFiltering"> & {
  options?: Harness["options"];
  supportsEffort?: boolean;
  supportsHostTools?: boolean;
  supportsSessionApprovals?: boolean;
  interrupts?: boolean;
  wakeOption?: Harness["wakeOption"];
  context?: HarnessContext;
  /** Validates the resume state's `data` that `state()` wrote. */
  lifecycleStateSchema?: z.ZodType<STATE>;
  models?: Harness["models"];
  discoverOptions?: Harness["discoverOptions"];
  permissionModes?: readonly PermissionMode<MODE>[];
  constraints?: readonly string[];
  nativeModes?: boolean;
  health?: Harness["health"];
  commands?: Harness["commands"];
  archive?: Harness["archive"];
};
type Start<MODE extends string, STATE extends JSONObject> = (options: HarnessV1StartOptions, resumed: STATE | undefined, events: SessionEvents) => Adapter<MODE, STATE>;

export function defineHarness<TOOLS extends ToolSet, MODE extends string = string, STATE extends JSONObject = {}>(
  harnessId: string,
  start: Start<MODE, STATE>,
  features: Features<MODE, STATE> & { builtinTools: TOOLS },
): Harness<TOOLS>;
export function defineHarness<MODE extends string = string, STATE extends JSONObject = {}>(harnessId: string, start: Start<MODE, STATE>, features?: Features<MODE, STATE>): Harness<{}>;
export function defineHarness<MODE extends string, STATE extends JSONObject>(
  harnessId: string,
  start: Start<MODE, STATE>,
  features: Features<MODE, STATE> & { builtinTools?: ToolSet } = {},
): Harness {
  const unsupported = (message: string) => new HarnessCapabilityUnsupportedError({ message: `The ${harnessId} harness cannot ${message}.`, harnessId });
  const cannot = (what: string) => async (): Promise<never> => {
    throw unsupported(what);
  };
  return {
    specificationVersion: "harness-v1",
    harnessId,
    supportsBuiltinToolApprovals: features.supportsBuiltinToolApprovals,
    supportsBuiltinToolFiltering: features.supportsBuiltinToolFiltering,
    lifecycleStateSchema: features.lifecycleStateSchema,
    builtinTools: features.builtinTools ?? {},
    options: [...(features.options ?? []), idleReleaseOption],
    supportsEffort: features.supportsEffort,
    supportsHostTools: features.supportsHostTools,
    supportsSessionApprovals: features.supportsSessionApprovals,
    interrupts: features.interrupts,
    wakeOption: features.wakeOption,
    context: features.context,
    discoverOptions: features.discoverOptions,
    models: features.models ?? (async () => []),
    permissionModes: features.permissionModes ?? [],
    constraints: features.constraints,
    nativeModes: features.nativeModes,
    health: features.health ?? (async () => ({ installed: true, message: "Ready" })),
    commands: features.commands ?? (async () => []),
    archive: features.archive,
    async doStart(options) {
      const { resumeFrom } = options;
      if (options.continueFrom || resumeFrom?.continueFrom) throw unsupported("continue a suspended turn");
      if (options.builtinToolFiltering && !features.supportsBuiltinToolFiltering) throw unsupported("enforce built-in tool filtering");
      if (resumeFrom && resumeFrom.harnessId !== harnessId) throw new Error(`A ${resumeFrom.harnessId} session cannot resume in the ${harnessId} harness.`);
      let title: string | undefined;
      const titleListeners = new Set<(title: string) => void>();
      let nativeOptions: { options: NativeOption[]; model?: string } | undefined;
      const optionListeners = new Set<(options: NativeOption[], model?: string) => void>();
      let observer: Unprompted | undefined;
      const questions = questioner((part) => (observer?.part(part), !!observer));
      const events: SessionEvents = {
        ask: questions.ask,
        unprompted: { part: (part) => observer?.part(part), turn: (reason) => observer?.turn(reason) },
        options(options, model) {
          nativeOptions = { options, model };
          optionListeners.forEach((listener) => listener(options, model));
        },
        title(next) {
          next = next.trim();
          if (!next || next === title) return;
          title = next;
          titleListeners.forEach((listener) => listener(next));
        },
      };
      const adapter = start(options, resumeFrom && features.lifecycleStateSchema?.parse(resumeFrom.data), events);
      const close = () => (questions.cancelAll(), adapter.close());
      options.abortSignal?.addEventListener("abort", close, { once: true });
      const resumeState = () => ({ type: "resume-session", harnessId, specificationVersion: "harness-v1", data: adapter.state() }) as const;
      const end = async () => {
        close();
        return resumeState();
      };
      return {
        sessionId: options.sessionId,
        isResume: Boolean(resumeFrom),
        resumeState,
        doPromptTurn: (turn) => adapter.promptTurn(turn),
        async setPermissionMode(mode) {
          // An agent's own modes are its to name: the adapter takes the ones it advertises and ignores the rest.
          const native = (id: string): id is MODE => features.nativeModes === true;
          const known = native(mode) ? mode : features.permissionModes?.find((known) => known.id === mode)?.id;
          if (known !== undefined) await adapter.setPermissionMode?.(known);
        },
        observeOptions(listener) {
          optionListeners.add(listener);
          if (nativeOptions) listener(nativeOptions.options, nativeOptions.model);
          return () => void optionListeners.delete(listener);
        },
        observeUnprompted(next) {
          observer = next;
          return () => void (observer === next && (observer = undefined));
        },
        observeTitle(listener) {
          titleListeners.add(listener);
          if (title) listener(title);
          return () => void titleListeners.delete(listener);
        },
        async doCompact(instructions, settings) {
          if (!adapter.compact) throw unsupported("compact on request");
          await adapter.compact(instructions, settings);
        },
        doContinueTurn: cannot("continue a suspended turn"),
        doSuspendTurn: cannot("suspend a turn"),
        doDetach: end,
        doStop: end,
        doDestroy: async () => close(),
      } satisfies Session;
    },
  };
}

export const unsupportedSetting = (setting: string, details?: string) =>
  ({ type: "unsupported-setting", setting, details }) satisfies HarnessV1CallWarning;

/** Opens a turn's stream; host tools and skills are not run by these adapters yet. */
export function startTurn({ emit, tools, skills }: Pick<HarnessV1PromptTurnOptions, "emit" | "tools" | "skills">, modelId: string | undefined, warnings: HarnessV1CallWarning[] = []) {
  emit({
    type: "stream-start",
    modelId,
    warnings: [
      ...warnings,
      ...tools.map((tool) => ({ type: "unsupported-tool", tool: tool.name, details: "host tools are not run yet" }) as const),
      ...skills.map((skill) => unsupportedSetting("skills", skill.name)),
    ],
  });
}

export function finishTurn(
  emit: Emit,
  finishReason: LanguageModelV4FinishReason,
  usage: LanguageModelV4Usage = emptyUsage,
  harnessMetadata?: Record<string, Record<string, JSONValue>>,
) {
  emit({ type: "finish-step", finishReason, usage });
  emit({ type: "finish", finishReason, totalUsage: usage, harnessMetadata });
}

/**
 * An adapter's running turn, which ends once: the agent's finish, its failure, or the host's abort (ends at once as
 * `interrupted` and runs `onStop`). Once ended, later parts are dropped, `done` resolves, and unread steers are refused.
 */
export function adapterTurn<Sink extends Pick<HarnessV1PromptTurnOptions, "emit" | "abortSignal">>({ emit, abortSignal }: Sink) {
  let ended = false;
  const { promise: done, resolve } = deferred<void>();
  let stopAgent = (_unread: string[]) => {};
  /** The host stopped it (perhaps before the adapter could say how to stop the agent), with these steers unread. */
  let stopping: string[] | undefined;
  /** Steers sent and not taken in yet, by the adapter's id for each. */
  const steers = new Map<string, { taken: () => void; refused: (error: Error) => void }>();
  const questions = questioner((part) => !ended && (emit(part), true));
  const finish = (finishReason: LanguageModelV4FinishReason, usage?: LanguageModelV4Usage, harnessMetadata?: Record<string, Record<string, JSONValue>>) => {
    if (ended) return;
    finishTurn(emit, finishReason, usage, harnessMetadata);
    ended = true;
    questions.cancelAll();
    abortSignal?.removeEventListener("abort", stopped);
    const why = new Error(stopping ? "Stopped before the agent read it" : "The turn ended before the agent read it");
    steers.forEach(({ refused }) => refused(why));
    steers.clear();
    resolve();
  };
  function stopped() {
    if (ended) return;
    const unread = (stopping = [...steers.keys()]);
    finish({ unified: "interrupted", raw: "stopped" });
    stopAgent(unread);
  }
  abortSignal?.addEventListener("abort", stopped, { once: true });
  return {
    done,
    get ended() {
      return ended;
    },
    emit: (part: HarnessV1StreamPart) => void (ended || emit(part)),
    /** Asks the user in this turn; cancelled once it has ended. */
    ask: questions.ask,
    finish,
    /** The turn failed: its error, then its end. */
    fail(error: unknown) {
      if (ended) return;
      emit({ type: "error", error });
      finish({ unified: "error", raw: "error" });
    },
    /**
     * A steer the adapter sends the agent as `id`: resolves once the agent takes it in (`took`), and is refused if the
     * turn ends first (at once, if it has).
     */
    steer: (id: string) =>
      new Promise<void>((taken, refused) => {
        if (ended) refused(new Error("The turn has ended"));
        else steers.set(id, { taken, refused });
      }),
    /** The agent took in the steer `id`. */
    took(id: string) {
      steers.get(id)?.taken();
      steers.delete(id);
    },
    /** The agent could not take in the steer `id` (it refused it): it goes back to the user. */
    refuse(id: string, error: Error) {
      steers.get(id)?.refused(error);
      steers.delete(id);
    },
    /** How many steers the agent has not taken in yet. */
    get unread() {
      return steers.size;
    },
    /** The steers the agent has not taken in yet, by id. */
    unreadIds: () => [...steers.keys()],
    /**
     * How to stop the agent's turn once the host stops it (at once, if it already has), told which steers the agent
     * had not read: refused here, but perhaps still held by the agent.
     */
    onStop(stop: (unread: string[]) => void) {
      stopAgent = stop;
      if (stopping) stop(stopping);
      else if (abortSignal?.aborted) stopped();
    },
  };
}
export type AdapterTurn = ReturnType<typeof adapterTurn>;

export const emptyUsage: LanguageModelV4Usage = {
  inputTokens: { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: undefined, text: undefined, reasoning: undefined },
};

export const noHostTools = async (): Promise<never> => {
  throw new HarnessCapabilityUnsupportedError({ message: "These harnesses run no host tools yet." });
};

// The shape of the AI SDK's `extractHarnessPromptContent`, whose module needs Node. Images are base64 or `data:` URLs.
type LocalFile = { type: "file"; url: URL; mediaType: string; filename?: string };
type PromptContent = string | ({ type: "text"; text: string } | { type: "image"; data: string; mediaType: string } | LocalFile)[];

export function attachmentText(file: LocalFile): string {
  const { hostname, pathname } = file.url;
  const local = decodeURIComponent(pathname).replace(/^\/(?=[A-Za-z]:\/)/, "");
  const path = hostname ? `//${hostname}${local}` : local;
  return `Attached file ${JSON.stringify(file.filename ?? "attachment")}. Read it from ${JSON.stringify(path)} as needed.`;
}

export function promptContent(prompt: HarnessV1Prompt): PromptContent {
  if (typeof prompt === "string") return prompt;
  const { content } = prompt;
  if (typeof content === "string") return content;
  if (content.every((part) => part.type === "text")) return content.map((part) => part.text).join("\n\n");
  return content.map((part) => {
    if (part.type === "text") return { type: "text", text: part.text };
    if (part.type === "file" && part.data instanceof URL && part.data.protocol === "file:") {
      return { type: "file", url: part.data, mediaType: part.mediaType, filename: part.filename };
    }
    const data = part.type === "image" ? part.image : part.type === "file" ? part.data : undefined;
    const dataUrl = typeof data === "string" ? /^data:([^;,]+);base64,(.*)$/s.exec(data) : null;
    const mediaType = dataUrl?.[1] ?? (part.type === "image" || part.type === "file" ? part.mediaType : undefined);
    if (typeof data !== "string" || !mediaType?.startsWith("image/"))
      throw new HarnessCapabilityUnsupportedError({ message: `Prompts take text and inline images (base64 or data: URLs) with a media type, not this ${part.type} part.` });
    return { type: "image", data: dataUrl?.[2] ?? data, mediaType };
  });
}

/**
 * A change to a subagent's run, keyed by the tool call that started it. HarnessV1 has no part for it, so it travels as
 * a `raw` part (`subagentPart`) that the transport keeps whole as a `data-subagent` part and stamps with times.
 * Not a preliminary tool output: a run outlives its call (background agents, Codex spawns).
 */
export type SubagentEvent = { type: "koi-subagent"; toolCallId: string } & Partial<Subagent>;

export const subagentPart = (toolCallId: string, change: Omit<SubagentEvent, "type" | "toolCallId">): HarnessV1StreamPart => ({
  type: "raw",
  rawValue: { type: "koi-subagent", toolCallId, ...change } satisfies SubagentEvent,
});

export const isSubagentEvent = (value: unknown): value is SubagentEvent =>
  typeof value === "object" && value !== null && "type" in value && value.type === "koi-subagent" && "toolCallId" in value && typeof value.toolCallId === "string";

/** `part` marked as a step of the subagent `parent` started (`nested`); other parts go as they are. */
export function nestUnder(part: HarnessV1StreamPart, parent: string): HarnessV1StreamPart {
  switch (part.type) {
    case "text-start": case "text-delta": case "text-end": case "reasoning-start": case "reasoning-delta": case "reasoning-end":
      return { ...part, harnessMetadata: { ...part.harnessMetadata, ...nested(parent) } };
    case "tool-input-start": case "tool-call": case "tool-result":
      return { ...part, providerMetadata: { ...part.providerMetadata, ...nested(parent) } };
    default:
      return part;
  }
}

/** The subagent run `part` is a step of (`nestUnder`); none for the main agent's own. */
export function nestedParent(part: HarnessV1StreamPart): string | undefined {
  let id: JSONValue | undefined;
  switch (part.type) {
    case "text-start": case "text-delta": case "text-end": case "reasoning-start": case "reasoning-delta": case "reasoning-end":
      id = part.harnessMetadata?.koi?.parentToolCallId;
      break;
    case "tool-input-start": case "tool-call": case "tool-result":
      id = part.providerMetadata?.koi?.parentToolCallId;
      break;
  }
  return typeof id === "string" ? id : undefined;
}
