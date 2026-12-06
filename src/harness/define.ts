// What every adapter shares: the `HarnessV1` shell, the session lifecycle
// around it, and the stream parts that start and finish a turn. An adapter
// brings only its turns and what resuming it needs.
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
import type { JSONObject, JSONValue, LanguageModelV4FinishReason, LanguageModelV4Usage } from "@ai-sdk/provider";
import type { Experimental_SandboxSession as SandboxSession } from "@ai-sdk/provider-utils";
import type { z } from "zod";
import { nested, type Subagent } from "../host/messages";

export type Emit = (part: HarnessV1StreamPart) => void;

/** A model a harness offers, for a picker; its `id` is what a turn's `model` takes. */
export type HarnessModel = { id: string; label: string; description?: string; isDefault?: boolean };

/**
 * A permission mode as the agent itself names it (Claude Code's `PermissionMode`,
 * Codex's approval presets): `id` is the agent's own, passed straight through.
 * `isDefault`: the mode a session starts in until the user picks another.
 */
export type PermissionMode<Id extends string = string> = { id: Id; label: string; description: string; icon?: string; dangerous?: boolean; isDefault?: boolean };

/**
 * A command the composer offers after `/`, as the agent lists it: Claude Code's slash commands (its own, the user's,
 * a project's, a plugin's or an MCP server's prompts) and its subagents, Codex's skills.
 */
export type SlashCommand = { name: string; description?: string; argumentHint?: string; kind: "command" | "skill" | "agent" | "builtin" };

/** A user's answer to a tool approval: this call only, every like call this session, or no. */
export type ApprovalDecision = "allow" | "allow-session" | "deny";
export const approvalDecisions = ["allow", "allow-session", "deny"] as const satisfies ApprovalDecision[];

/** Whether an agent's CLI is on this machine and signed in; `message` says what to do when it is not. */
export type Health = { installed: boolean; version?: string; signedIn?: boolean; message: string };

/**
 * A turn's control, whose approvals also take a scope (`session`: allow like calls for the rest of the session). These
 * adapters' `submitUserMessage` (HarnessV1's steering) resolves once the agent has taken the message into the turn (it
 * may wait for the turn's next step), and never if it does not.
 */
export type PromptControl = HarnessV1PromptControl & {
  submitToolApproval(input: { approvalId: string; approved: boolean; reason?: string; session?: boolean }): PromiseLike<void>;
};

/** A session that can change its permission mode while it runs. */
export type Session = Omit<HarnessV1Session, "doPromptTurn"> & {
  doPromptTurn(options: HarnessV1PromptTurnOptions): PromiseLike<PromptControl>;
  /** One of the harness's `permissionModes` ids (others are ignored): at once where the runtime allows it (Claude), else from the next turn (Codex). */
  setPermissionMode(mode: string): PromiseLike<void>;
  /**
   * Calls `listener` with the agent's own title for the session whenever it names
   * or renames it (the latest at once, if it has one); returns the unsubscribe.
   * Not a `HarnessV1StreamPart`: an agent may name a session between turns.
   */
  observeTitle(listener: (title: string) => void): () => void;
};

/** What an adapter reports about its session outside any turn. */
type SessionEvents = {
  /** The agent's own title for the session (e.g. Codex's `thread/name/updated`). */
  title(title: string): void;
};

type Adapter<MODE extends string = string, STATE extends JSONObject = JSONObject> = {
  promptTurn(options: HarnessV1PromptTurnOptions): PromiseLike<PromptControl>;
  /** Absent: the adapter runs every turn the same way. */
  setPermissionMode?(mode: MODE): PromiseLike<void> | void;
  /** What resuming this session needs; it becomes the resume state's `data`. */
  state(): STATE;
  close(): void;
  compact?(instructions?: string): PromiseLike<void>;
};

/**
 * A `HarnessV1` that also lists its models and permission modes, reports its
 * CLI's health, and whose sessions change modes and approve for the session.
 */
export type Harness<TOOLS extends ToolSet = ToolSet> = Omit<HarnessV1<TOOLS>, "doStart"> & {
  doStart(options: HarnessV1StartOptions): PromiseLike<Session>;
  models(sandbox: SandboxSession): Promise<HarnessModel[]>;
  /** The agent's own permission modes; none: it has no modes to pick. */
  permissionModes: readonly PermissionMode[];
  health(sandbox: SandboxSession): Promise<Health>;
  /** What the agent offers after `/` in `workDir`: nothing billed, no session needed. */
  commands(sandbox: SandboxSession, workDir: string): Promise<SlashCommand[]>;
};

/** What a harness offers besides its sessions; each is optional. */
type Features<MODE extends string, STATE extends JSONObject> = {
  supportsBuiltinToolApprovals?: boolean;
  /** Validates the resume state's `data` that `state()` wrote. */
  lifecycleStateSchema?: z.ZodType<STATE>;
  models?: Harness["models"];
  permissionModes?: readonly PermissionMode<MODE>[];
  health?: Harness["health"];
  commands?: Harness["commands"];
};
type Start<MODE extends string, STATE extends JSONObject> = (options: HarnessV1StartOptions, resumed: STATE | undefined, events: SessionEvents) => Adapter<MODE, STATE>;

/** A harness of `start`'s sessions, typed by the agent's own tools (`builtinTools`); none: it declares no tools. */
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
    lifecycleStateSchema: features.lifecycleStateSchema,
    builtinTools: features.builtinTools ?? {},
    models: features.models ?? (async () => []),
    permissionModes: features.permissionModes ?? [],
    health: features.health ?? (async () => ({ installed: true, message: "Ready" })),
    commands: features.commands ?? (async () => []),
    async doStart(options) {
      const { resumeFrom } = options;
      if (resumeFrom && resumeFrom.harnessId !== harnessId) throw new Error(`A ${resumeFrom.harnessId} session cannot resume in the ${harnessId} harness.`);
      let title: string | undefined;
      const titleListeners = new Set<(title: string) => void>();
      const events: SessionEvents = {
        title(next) {
          next = next.trim();
          if (!next || next === title) return;
          title = next;
          titleListeners.forEach((listener) => listener(next));
        },
      };
      const adapter = start(options, resumeFrom && features.lifecycleStateSchema?.parse(resumeFrom.data), events);
      options.abortSignal?.addEventListener("abort", adapter.close, { once: true });
      const end = async () => {
        adapter.close();
        return { type: "resume-session", harnessId, specificationVersion: "harness-v1", data: adapter.state() } as const;
      };
      return {
        sessionId: options.sessionId,
        isResume: Boolean(resumeFrom),
        doPromptTurn: (turn) => adapter.promptTurn(turn),
        async setPermissionMode(mode) {
          const known = features.permissionModes?.find((known) => known.id === mode);
          if (known) await adapter.setPermissionMode?.(known.id);
        },
        observeTitle(listener) {
          titleListeners.add(listener);
          if (title) listener(title);
          return () => void titleListeners.delete(listener);
        },
        async doCompact(instructions) {
          if (!adapter.compact) throw unsupported("compact on request");
          await adapter.compact(instructions);
        },
        doContinueTurn: cannot("continue a suspended turn"),
        doSuspendTurn: cannot("suspend a turn"),
        doDetach: end,
        doStop: end,
        doDestroy: async () => adapter.close(),
      } satisfies Session;
    },
  };
}

export const unsupportedSetting = (setting: string, details?: string) =>
  ({ type: "unsupported-setting", setting, details }) satisfies HarnessV1CallWarning;

/** Opens a turn's stream; host tools and skills are not run by these adapters yet. */
export function startTurn({ emit, tools, skills }: HarnessV1PromptTurnOptions, modelId: string | undefined, warnings: HarnessV1CallWarning[] = []) {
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
 * An adapter's running turn: where its parts go, the messages it is steered with, and its end, which comes once: the
 * agent's finish, its failure, or the host stopping it (the turn's `abortSignal`), which ends it at once as
 * `interrupted` and runs what `onStop` set to stop the agent. Ended, what the agent still sends of it is dropped, `done`
 * resolves, and every steer the agent has not taken in is refused: it goes back to the user, never into another turn.
 */
export function adapterTurn({ emit, abortSignal }: HarnessV1PromptTurnOptions) {
  let ended = false;
  let resolve = () => {};
  const done = new Promise<void>((settle) => (resolve = settle));
  let stopAgent = (_unread: string[]) => {};
  /** The host stopped it (perhaps before the adapter could say how to stop the agent), with these steers unread. */
  let stopping: string[] | undefined;
  /** Steers sent and not taken in yet, by the adapter's id for each. */
  const steers = new Map<string, { taken: () => void; refused: (error: Error) => void }>();
  const finish = (finishReason: LanguageModelV4FinishReason, usage?: LanguageModelV4Usage, harnessMetadata?: Record<string, Record<string, JSONValue>>) => {
    if (ended) return;
    finishTurn(emit, finishReason, usage, harnessMetadata);
    ended = true;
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

const emptyUsage: LanguageModelV4Usage = {
  inputTokens: { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: undefined, text: undefined, reasoning: undefined },
};

export const noHostTools = async (): Promise<never> => {
  throw new HarnessCapabilityUnsupportedError({ message: "These harnesses run no host tools yet." });
};

/**
 * A prompt as text, or as text and inline images: the shape of the AI SDK's
 * `extractHarnessPromptContent`, whose module needs Node. Images are base64
 * strings or `data:` URLs.
 */
type PromptContent = string | ({ type: "text"; text: string } | { type: "image"; data: string; mediaType: string })[];

export function promptContent(prompt: HarnessV1Prompt): PromptContent {
  if (typeof prompt === "string") return prompt;
  const { content } = prompt;
  if (typeof content === "string") return content;
  if (content.every((part) => part.type === "text")) return content.map((part) => part.text).join("\n\n");
  return content.map((part) => {
    if (part.type === "text") return { type: "text", text: part.text };
    const data = part.type === "image" ? part.image : part.type === "file" ? part.data : undefined;
    const dataUrl = typeof data === "string" ? /^data:([^;,]+);base64,(.*)$/s.exec(data) : null;
    const mediaType = dataUrl?.[1] ?? (part.type === "image" || part.type === "file" ? part.mediaType : undefined);
    if (typeof data !== "string" || !mediaType?.startsWith("image/"))
      throw new HarnessCapabilityUnsupportedError({ message: `Prompts take text and inline images (base64 or data: URLs) with a media type, not this ${part.type} part.` });
    return { type: "image", data: dataUrl?.[2] ?? data, mediaType };
  });
}

/**
 * A change to a subagent's run, keyed by the tool call that started it: what the adapter learned (its task, its
 * status, its report, its usage). HarnessV1 has no part for it, so it travels as its adapter-specific `raw` part
 * (`subagentPart`); the transport keeps each run whole as a `data-subagent` part (a typed data part, replaced by id)
 * and stamps its times. Not the AI SDK's preliminary tool output: the call's output is the agent's own (Claude's
 * `AgentOutput`, Codex's spawn result), a run outlives its call (a background agent, a Codex spawn, which returns at
 * once), and its steps, approvals included, are the reply's own tool parts (`nestUnder`), not a nested message.
 */
export type SubagentEvent = { type: "koi-subagent"; toolCallId: string } & Partial<Omit<Subagent, "startedAt" | "endedAt">>;

export const subagentPart = (toolCallId: string, change: Omit<SubagentEvent, "type" | "toolCallId">): HarnessV1StreamPart => ({
  type: "raw",
  rawValue: { type: "koi-subagent", toolCallId, ...change } satisfies SubagentEvent,
});

export const isSubagentEvent = (value: unknown): value is SubagentEvent =>
  typeof value === "object" && value !== null && "type" in value && value.type === "koi-subagent" && "toolCallId" in value && typeof value.toolCallId === "string";

/**
 * `part` as a step of the subagent `parent` started: marked with its parent (`nested`), in a tool call's
 * `providerMetadata` or a text's `harnessMetadata`, which the transport carries into the UI part. Other parts go as they are.
 */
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
