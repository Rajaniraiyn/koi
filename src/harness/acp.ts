import { z } from "zod";
import { approvalMetadata } from "./approval";
import { adapterTurn, defineHarness, emptyUsage, noHostTools, promptContent, startTurn, type AdapterTurn, type Emit, type HarnessModel, type SlashCommand } from "./define";
import { choicesOf, connectAcp, isSelect, optionId, type AcpOption, type AcpPermission, type AcpProfile, type AcpSession, type AcpTool, type AcpUpdate, type AcpVersion, type AcpConnection } from "./acp-connection";
import { isModelNativeOption, type HarnessOption, type NativeOption } from "./settings";
import type { SandboxSession } from "./sandbox";
import { deferred } from "../lib/deferred";
import { messageOf } from "../lib/errors";

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const lifecycleStateSchema = z.object({ sessionId: z.string().optional() });
/** `quietMs` overrides `defaultQuietMs` (ACP v1's autonomous turns end on silence), for tests. */
type Profile = AcpProfile & { options?: readonly HarnessOption[]; modelOption?: string; quietMs?: number };
/**
 * ACP v1 has no foreground start/idle signal for the main session (its `state_update` describes child sessions, sent only
 * to clients that advertise `subagents`, which Koi does not). Koi's own rule for a v1 turn nobody prompted: it starts at
 * the first agent message, thought or tool call that arrives with no prompt running, and ends after this long without any
 * update while no tool call or approval is unfinished. The same time after a prompt's turn settles swallows its late tail.
 */
const defaultQuietMs = 2_000;
type ApprovalOutcome = { outcome: { outcome: "cancelled" } | { outcome: "selected"; optionId: string } };
const cancelled: ApprovalOutcome = { outcome: { outcome: "cancelled" } };

function controls(options: readonly AcpOption[]): NativeOption[] {
  return options.flatMap((option): NativeOption[] => {
    const field = { id: optionId(option), label: option.name, detail: option.description ?? undefined, category: option.category ?? undefined };
    if (option.type === "boolean" && typeof option.currentValue === "boolean") return [{ ...field, kind: "switch", value: option.currentValue }];
    if (!isSelect(option)) return [];
    return [{
      ...field, kind: "choice", value: option.currentValue,
      choices: choicesOf(option).map(({ value, name, description, group }) => ({ id: value, label: name, detail: description ?? undefined, group })),
    }];
  });
}

const modelOf = (options: readonly AcpOption[], profile: Profile) =>
  options.find((option): option is Extract<AcpOption, { type: "select" }> =>
    isSelect(option) && (profile.modelOption ? optionId(option) === profile.modelOption : option.category === "model"));

const groupedName = (name: string) => name.toLowerCase().replace(/[\s_-]+/g, "");

/** The runtime's group or provider qualifier can be shown separately from its model name. */
function modelChoice(id: string, name: string, description: string | null | undefined, isDefault: boolean, group?: string): HarnessModel {
  const prefix = /^(.+?)\s+\/\s+(.+)$/.exec(name);
  const namespace = id.includes("/") ? id.split("/", 1)[0] : undefined;
  if (prefix && [group, namespace].some((part) => part && groupedName(part) === groupedName(prefix[1]))) {
    name = prefix[2];
    group ??= prefix[1];
  }
  return { id, label: name, description: description ?? undefined, isDefault, group };
}

type SessionSetup = Awaited<ReturnType<Awaited<ReturnType<typeof connectAcp>>["setup"]>>;
type ModeOption = Extract<NativeOption, { kind: "choice" }>;

function legacyModeOf(setup: SessionSetup): ModeOption | undefined {
  if (!("modes" in setup) || !setup.modes) return;
  return {
    id: "acp-mode", category: "mode", label: "Mode", kind: "choice", value: setup.modes.currentModeId,
    choices: setup.modes.availableModes.map(({ id, name, description }) => ({ id, label: name, detail: description ?? undefined })),
  };
}

function visibleControls(config: readonly AcpOption[], profile: Profile, legacyMode?: ModeOption) {
  const model = modelOf(config, profile);
  return [
    ...controls(config).filter(({ id }) => !model || id !== optionId(model)),
    ...(legacyMode && !config.some((option) => option.category === "mode") ? [legacyMode] : []),
  ];
}

const finishReason = (raw: string) => ({
  unified: raw === "end_turn" ? "stop" : raw === "cancelled" ? "interrupted" : raw === "refusal" ? "content-filter"
    : raw === "max_tokens" || raw === "max_turn_requests" ? "length" : raw === "error" ? "error" : "other",
  raw,
} as const);

const toolName = (kind?: string | null) => kind === "execute" ? "command" : kind || "tool";
const isFinal = (status?: string | null) => status === "completed" || status === "failed" || status === "cancelled";
const textIn = (blocks: readonly { type: string; text?: unknown }[] | undefined) =>
  blocks?.flatMap((part) => part.type === "text" && typeof part.text === "string" ? [part.text] : []).join("") ?? "";

function outputOf(tool: AcpTool) {
  // Keep structured inputs and results for provider-specific rendering.
  const flattened = tool.content?.flatMap((part) => part.type === "content" && isRecord(part.content) && part.content.type === "text" && typeof part.content.text === "string" ? [part.content.text] : []).join("\n");
  return flatJson(tool.rawOutput) ?? (flattened || (tool.content?.length ? flatJson(tool.content) : undefined)) ?? tool.title ?? "";
}

function flatJson(value: unknown) {
  const result = z.json().safeParse(value);
  return result.success ? result.data : undefined;
}

/** One ACP client for installed coding agents, with the HarnessV1 lifecycle and stream. */
export function createAcpHarness(profile: Profile) {
  type Probe = { models: HarnessModel[]; options: NativeOption[]; commands: SlashCommand[] };
  type ProbeEntry = { pending: Promise<Probe>; expires: number };
  const probeLifetime = 60_000;
  const probes = new WeakMap<SandboxSession, Map<string, ProbeEntry>>();
  const versions = new WeakMap<SandboxSession, { version: AcpVersion; expires: number }>();

  async function connect(sandbox: SandboxSession, cwd: string, handlers: Parameters<typeof connectAcp>[3]) {
    const last = versions.get(sandbox);
    const connection = await connectAcp(profile, sandbox, cwd, handlers, last && last.expires > Date.now() ? last.version : undefined);
    if (!last || last.version !== connection.version || last.expires <= Date.now()) {
      versions.set(sandbox, { version: connection.version, expires: Date.now() + probeLifetime });
    }
    return connection;
  }

  async function probe(sandbox: SandboxSession, cwd: string, selectedModel?: string): Promise<Probe> {
    let sessionId: string | undefined;
    let updated: readonly AcpOption[] | undefined;
    const connection = await connect(sandbox, cwd, {
      update(id, part) {
        if (id === sessionId && part.sessionUpdate === "config_option_update") updated = part.configOptions;
      },
      permission: async () => cancelled,
    });
    const timer = setTimeout(connection.close, 6_000);
    try {
      const snapshot = await connection.setup();
      sessionId = snapshot.sessionId;
      let options: readonly AcpOption[] = snapshot.configOptions ?? [];
      const model = modelOf(options, profile);
      const legacy = "models" in snapshot ? snapshot.models : undefined;
      const models = model ? choicesOf(model).map(({ value, name, description, group }) => modelChoice(value, name, description, value === model.currentValue, group))
        : legacy?.availableModels.map(({ modelId, name, description }) => modelChoice(modelId, name, description, modelId === legacy.currentModelId)) ?? [];
      const requested = selectedModel && models.find(({ id }) => id === selectedModel);
      let modelSettingsKnown = !selectedModel || Boolean(requested && requested.isDefault);
      if (requested && !requested.isDefault) {
        const result = model ? await connection.setOption(sessionId, optionId(model), requested.id)
          : await connection.setLegacyModel(sessionId, requested.id);
        // Legacy model selectors sometimes return only an acknowledgement. In that case wait for the live session to
        // advertise its model-dependent options, rather than projecting those of the default model into the composer.
        const next = updated ?? result?.configOptions;
        if (next) {
          options = next;
          const nextModel = modelOf(options, profile);
          modelSettingsKnown = !nextModel || nextModel.currentValue === requested.id;
        }
      }
      const inputModalities: NonNullable<HarnessModel["inputModalities"]> = ["text"];
      if (connection.image) inputModalities.push("image");
      if (connection.audio) inputModalities.push("audio");
      return {
        models: models.map((entry) => ({ ...entry, inputModalities, inputModalityScope: "session" })),
        options: visibleControls(options, profile, legacyModeOf(snapshot)).filter((item) => modelSettingsKnown || !isModelNativeOption(item)),
        commands: "availableCommands" in snapshot ? (snapshot.availableCommands ?? []).flatMap((cmd) => "name" in cmd && typeof cmd.name === "string" ? [{ name: cmd.name, description: cmd.description ?? undefined, kind: "command" as const }] : []) : [],
      };
    } finally {
      if (sessionId) await connection.deleteProbe?.(sessionId).catch(() => {});
      clearTimeout(timer);
      connection.close();
    }
  }

  function discover(sandbox: SandboxSession, cwd: string, model?: string) {
    const cache = probes.get(sandbox) ?? new Map<string, ProbeEntry>();
    probes.set(sandbox, cache);
    const key = JSON.stringify([cwd, model]);
    const existing = cache.get(key);
    const now = Date.now();
    if (existing && existing.expires > now) return existing.pending;
    for (const [cachedKey, entry] of cache) if (entry.expires <= now) cache.delete(cachedKey);
    if (cache.size >= 24) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    const baseline = model === undefined ? undefined : cache.get(JSON.stringify([cwd, undefined]));
    const pending = baseline
      ? baseline.pending.then((report) => report.models.some((item) => item.isDefault && item.id === model) ? report : probe(sandbox, cwd, model))
      : probe(sandbox, cwd, model);
    const entry = { pending, expires: now + probeLifetime };
    cache.set(key, entry);
    void pending.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
    return pending;
  }

  return defineHarness(profile.id, (start, resumed, events) => {
    let nativeId = resumed?.sessionId;
    let opened: ReturnType<typeof open> | undefined;
    let connection: Awaited<ReturnType<typeof connectAcp>> | undefined;
    let config: readonly AcpOption[] = [];
    let legacyModel: string | undefined;
    let defaultModel: string | undefined;
    let modelOverridden = false;
    let legacyMode: ModeOption | undefined;
    let closed = false;
    /** Set once `setup()` returned: v1 `session/load` and v2 `session/resume` replay history as updates before that. */
    let ready = false;
    let active: ReturnType<typeof turn> | undefined;
    let settling: Promise<void> | undefined;
    let endedAt = 0;
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    const quietMs = profile.quietMs ?? defaultQuietMs;
    const originalValues = new Map<string, string | boolean>();
    const applied = new Set<string>();

    function publish() {
      const model = modelOf(config, profile)?.currentValue ?? legacyModel;
      events.options(visibleControls(config, profile, legacyMode), model);
    }

    function update(sessionId: string, part: AcpUpdate) {
      if (sessionId !== nativeId) return;
      if (part.sessionUpdate === "config_option_update") {
        config = part.configOptions;
        publish();
      } else if (part.sessionUpdate === "session_info_update" && part.title) {
        events.title(part.title);
      } else if (part.sessionUpdate === "current_mode_update" && legacyMode) {
        legacyMode = { ...legacyMode, value: part.currentModeId };
        publish();
      } else route(part);
    }

    /**
     * What arrives for the session's work. Updates belong to the running turn; with none running, the ones that
     * announce agent-initiated work open a turn of the host's (`events.unprompted`) and the rest are dropped.
     * Updates of other sessions (v2 children announced by `subagent_update`) are dropped by `update`, and
     * `subagent_update` and `background` snapshots are not rendered.
     */
    function route(part: AcpUpdate) {
      const working = active?.open ? active : startsWork(part) ? wake() : undefined;
      working?.update(part);
      if (working?.wakes && connection?.version === 1) settleQuietly(working);
    }

    /**
     * v2: `state_update` `running` (or `requires_action`) is how the agent announces foreground work, prompted or not;
     * `idle` and repeated snapshots never start any, and content with no state before it breaks the protocol: dropped.
     * v1: see `defaultQuietMs`; a tool call's update alone cannot start one (it may finish an earlier turn's call).
     */
    function startsWork(part: AcpUpdate) {
      if (!ready || closed) return false;
      if (connection?.version === 2) return part.sessionUpdate === "state_update" && (part.state === "running" || part.state === "requires_action");
      return !active && Date.now() - endedAt >= quietMs
        && (part.sessionUpdate === "agent_message_chunk" || part.sessionUpdate === "agent_thought_chunk" || part.sessionUpdate === "tool_call");
    }

    /** The host's turn for work the agent started by itself; none when no host takes it (its updates are dropped). */
    function wake() {
      const sink = events.unprompted.turn();
      const current = connection;
      const sessionId = nativeId;
      if (!sink || !current || !sessionId) return;
      const run = adapterTurn(sink);
      const working = active = turn(run, current.version, profile, true);
      startTurn({ ...sink, tools: [], skills: [] }, modelOf(config, profile)?.currentValue ?? legacyModel);
      stopWith(run, working, current, sessionId, track(working, working.settled));
      sink.drive({ done: run.done, submitToolApproval: working.approve, submitToolResult: noHostTools });
      return working;
    }

    function settleQuietly(working: NonNullable<typeof active>) {
      clearTimeout(quietTimer);
      quietTimer = setTimeout(() => {
        if (!working.open) return;
        if (working.busy) settleQuietly(working);
        else working.end("end_turn");
      }, quietMs);
    }

    /** `working` is the session's turn until `work` settles. */
    function track(working: NonNullable<typeof active>, work: Promise<void>) {
      const tracked = work.finally(() => {
        if (active === working) {
          active = undefined;
          clearTimeout(quietTimer);
        }
        if (settling === tracked) settling = undefined;
        endedAt = Date.now();
      });
      settling = tracked;
      return tracked;
    }

    /** When the host stops the turn: cancel it in the agent; a peer that never settles a cancelled turn cannot receive another safely. */
    function stopWith(run: AdapterTurn, working: NonNullable<typeof active>, current: AcpConnection, sessionId: string, settled: Promise<void>) {
      run.onStop(() => {
        working.cancelApprovals();
        void current.cancel(sessionId).catch(working.fail);
        const timer = setTimeout(current.close, 5_000);
        void settled.finally(() => clearTimeout(timer));
      });
    }

    async function open() {
      const current = await connect(start.sandboxSession, start.sessionWorkDir, {
        update,
        permission: (request, signal) => request.sessionId === nativeId && active ? active.permission(request, signal) : Promise.resolve(cancelled),
      });
      if (closed) { current.close(); throw new Error("ACP session closed."); }
      connection = current;
      const timeout = setTimeout(current.close, 12_000);
      try {
        const setup = await current.setup(nativeId);
        nativeId = setup.sessionId;
        config = setup.configOptions ?? [];
        legacyModel = "models" in setup ? setup.models?.currentModelId : undefined;
        defaultModel ??= modelOf(config, profile)?.currentValue ?? legacyModel;
        legacyMode = legacyModeOf(setup);
        for (const { id, value } of controls(config)) if (!originalValues.has(id)) originalValues.set(id, value);
        if (legacyMode && !originalValues.has(legacyMode.id)) originalValues.set(legacyMode.id, legacyMode.value);
        publish();
        ready = true;
        void current.closed.then(() => {
          if (connection !== current) return;
          connection = undefined;
          opened = undefined;
          ready = false;
          active?.fail(new Error("The ACP agent disconnected."));
        });
        return current;
      } catch (error) {
        current.close();
        opened = undefined;
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    }

    return {
      async promptTurn(options) {
        await settling;
        if (options.abortSignal?.aborted || closed) throw new Error("ACP turn stopped.");
        const current = await (opened ??= open().catch((error) => { opened = undefined; throw error; }));
        const sessionId = nativeId!;
        const setOption: AcpSession["setOption"] = async (id, value) => {
          const result = await current.setOption(sessionId, id, value);
          config = result.configOptions;
          publish();
        };
        const model = modelOf(config, profile);
        const nextModel = options.model ?? (modelOverridden ? defaultModel : undefined);
        if (nextModel && nextModel !== (model?.currentValue ?? legacyModel)) {
          if (model) await setOption(optionId(model), nextModel);
          else {
            const changed = await current.setLegacyModel(sessionId, nextModel);
            if (changed?.configOptions) config = changed.configOptions;
            legacyModel = nextModel;
          }
          for (const descriptor of controls(config).filter(isModelNativeOption)) {
            originalValues.set(descriptor.id, descriptor.value);
            applied.delete(descriptor.id);
          }
        }
        modelOverridden = options.model !== undefined;
        for (const descriptor of [...controls(config), ...(legacyMode ? [legacyMode] : [])]) {
          if (model && descriptor.id === optionId(model)) continue;
          const saved = options.options?.[descriptor.id];
          const value = saved ?? (applied.has(descriptor.id) ? originalValues.get(descriptor.id) : undefined);
          if (value === undefined || value === descriptor.value) continue;
          if (descriptor.kind === "switch" ? typeof value !== "boolean" : !descriptor.choices.some(({ id }) => id === value)) continue;
          if (descriptor.id === legacyMode?.id && typeof value === "string") {
            await current.setMode(sessionId, value);
            legacyMode = { ...legacyMode, value };
            publish();
          } else if (typeof value === "boolean" || typeof value === "string") await setOption(descriptor.id, value);
          if (saved === undefined) applied.delete(descriptor.id);
          else applied.add(descriptor.id);
        }
        await profile.configure?.({
          id: sessionId, version: current.version, config: () => config, setOption,
          setCustomOption: current.version === 2 ? async (id, type, value) => {
            config = (await current.setCustomOption(sessionId, id, type, value)).configOptions;
            publish();
          } : undefined,
          async setLegacyModel(modelId) {
            const changed = await current.setLegacyModel(sessionId, modelId);
            if (changed?.configOptions) config = changed.configOptions;
            legacyModel = modelId;
            publish();
          },
          extension: current.extension,
        }, options);
        publish();
        const content = promptContent(options.prompt);
        if (typeof content !== "string" && !current.image && content.some((part) => part.type === "image")) throw new Error("This ACP agent does not accept images.");
        const prompt = typeof content === "string" ? [{ type: "text" as const, text: content }]
          : content.map((part) => {
            if (part.type === "text") return part;
            if (part.type === "file") return { type: "resource_link" as const, uri: part.url.href, name: part.filename ?? "Attachment", mimeType: part.mediaType };
            return { type: "image" as const, data: part.data, mimeType: part.mediaType };
          });
        const run = adapterTurn(options);
        if (options.abortSignal?.aborted) {
          run.onStop(() => {});
          return { done: run.done, submitToolApproval: noHostTools, submitToolResult: noHostTools };
        }
        const working = active = turn(run, current.version, profile);
        startTurn(options, modelOf(config, profile)?.currentValue ?? legacyModel);
        const completed = track(working, (async () => {
          const response = await current.prompt(sessionId, prompt, profile.promptMeta?.(options));
          if ("stopReason" in response) working.end(response.stopReason);
          else working.acknowledge(response.messageId);
          await working.settled;
        })().catch(working.fail));
        stopWith(run, working, current, sessionId, completed);
        return { done: run.done, submitToolApproval: working.approve, submitToolResult: noHostTools };
      },
      state: () => ({ sessionId: nativeId }),
      close() {
        closed = true;
        clearTimeout(quietTimer);
        active?.fail(new Error("ACP session closed."));
        connection?.close();
      },
    };
  }, {
    supportsBuiltinToolApprovals: true,
    supportsSessionApprovals: false,
    lifecycleStateSchema,
    options: profile.options,
    discoverOptions: async (sandbox, cwd, model) => (await discover(sandbox, cwd, model)).options.filter(({ id }) => !profile.options?.some((option) => option.id === id)),
    models: async (sandbox, cwd) => cwd ? (await discover(sandbox, cwd)).models : [],
    commands: async (sandbox, cwd) => (await discover(sandbox, cwd)).commands,
    async health(sandbox, cwd) {
      if (!cwd) return { installed: false, message: profile.install };
      probes.delete(sandbox);
      try {
        const connection = await connect(sandbox, cwd, { update() {}, permission: async () => cancelled });
        connection.close();
        return { installed: true, version: connection.initial?.version, message: `ACP v${connection.version}` };
      } catch (error) {
        return { installed: false, message: `${profile.install} ${messageOf(error)}` };
      }
    },
  });
}

/**
 * One turn's updates. `wakes`: the agent started it (nobody prompted), so it has no accepted message to wait for and
 * v2 ends it at the `idle` snapshot that follows its `running` one.
 */
function turn(run: AdapterTurn, version: AcpVersion, profile: Profile, wakes = false) {
  const { promise: settled, resolve: settle } = deferred<void>();
  const tools = new Map<string, AcpTool>();
  const sentTools = new Map<string, string>();
  const chunks = new Map<string, { type: "text" | "reasoning"; text: string }>();
  const pending = new Map<string, (decision?: { approved: boolean }) => void>();
  const accepted = new Set<string>();
  let messageId: string | undefined;
  let foreground = false;
  let over = false;
  let idle: { ids: Set<string>; reason: string; error?: string } | undefined;

  function stream(type: "text" | "reasoning", id: string, text: string, replace = false) {
    if (!text) return;
    const key = `${type}:${id}`;
    const previous = chunks.get(key)?.text;
    if (previous === undefined) run.emit({ type: `${type}-start`, id: key });
    const delta = replace && previous !== undefined ? text.startsWith(previous) ? text.slice(previous.length) : "" : text;
    if (delta) run.emit({ type: `${type}-delta`, id: key, delta });
    chunks.set(key, { type, text: replace ? text : (previous ?? "") + text });
  }
  const cancelApprovals = () => pending.forEach((answer) => answer());
  const end = (reason: string, error?: string) => {
    cancelApprovals();
    chunks.forEach(({ type }, id) => run.emit({ type: `${type}-end`, id }));
    if (reason === "error") run.fail(new Error(error ?? "The ACP agent reported a failed turn."));
    else run.finish(finishReason(reason), emptyUsage);
    over = true;
    settle();
  };
  const complete = () => {
    if (idle && (wakes || (messageId && idle.ids.has(messageId)))) end(idle.reason, idle.error);
  };
  const call = (update: AcpTool, render = true) => {
    const id = update.toolCallId;
    const previous = tools.get(id);
    const tool = { ...previous, ...update };
    tools.set(id, tool);
    if (!render) return;
    const name = sentTools.get(id) ?? toolName(tool.kind);
    if (!sentTools.has(id)) {
      sentTools.set(id, name);
      run.emit({
        type: "tool-call", toolCallId: id, toolName: name, nativeName: tool.title ?? name, providerExecuted: true,
        input: JSON.stringify(flatJson(tool.rawInput) ?? { title: tool.title, locations: tool.locations }),
      });
    }
    if (isFinal(tool.status) && !isFinal(previous?.status)) {
      run.emit({ type: "tool-result", toolCallId: id, toolName: name, result: outputOf(tool), isError: tool.status !== "completed" });
    }
  };
  return {
    settled,
    wakes,
    /** Not settled yet: it takes the session's updates. */
    get open() { return !over; },
    /** A tool call or an approval has not finished. */
    get busy() { return pending.size > 0 || [...tools.values()].some(({ status }) => !isFinal(status)); },
    end,
    acknowledge(id: string) { messageId = id; complete(); },
    fail(error: unknown) { cancelApprovals(); run.fail(error); over = true; settle(); },
    cancelApprovals,
    update(part: AcpUpdate) {
      if (profile.update?.(part, run.emit)) return;
      switch (part.sessionUpdate) {
        case "user_message": case "user_message_chunk":
          if ("messageId" in part && typeof part.messageId === "string") accepted.add(part.messageId);
          break;
        case "agent_message_chunk": case "agent_thought_chunk":
          if (part.content.type === "text" && typeof part.content.text === "string") stream(part.sessionUpdate === "agent_message_chunk" ? "text" : "reasoning",
            "messageId" in part && typeof part.messageId === "string" ? part.messageId : "message", part.content.text);
          break;
        case "agent_message": case "agent_thought":
          if ("content" in part && Array.isArray(part.content) && "messageId" in part && typeof part.messageId === "string")
            stream(part.sessionUpdate === "agent_message" ? "text" : "reasoning", part.messageId, textIn(part.content), true);
          break;
        case "tool_call": case "tool_call_update":
          call(part);
          break;
        case "tool_call_content_chunk": {
          const existing = tools.get(part.toolCallId);
          call({ toolCallId: part.toolCallId, content: [...(existing?.content ?? []), part.content] });
          break;
        }
        case "state_update":
          if (version !== 2) break;
          if (part.state === "running" || part.state === "requires_action") foreground = true;
          if (part.state === "idle" && foreground) {
            foreground = false;
            idle = {
              ids: new Set(accepted), reason: typeof part.stopReason === "string" ? part.stopReason : "end_turn",
              error: "error" in part && isRecord(part.error) && typeof part.error.message === "string" ? part.error.message : undefined,
            };
            complete();
          }
          break;
      }
    },
    permission(request: AcpPermission, signal: AbortSignal): Promise<ApprovalOutcome> {
      if (run.ended || signal.aborted) return Promise.resolve(cancelled);
      // ACP's "always" choices may persist past this session.
      const allow = request.options.find(({ kind }) => kind === "allow_once");
      const deny = request.options.find(({ kind }) => kind === "reject_once");
      if (!allow && !deny) return Promise.resolve(cancelled);
      const subject = "subject" in request ? request.subject : undefined;
      const tool = "toolCall" in request ? request.toolCall : subject?.type === "tool_call" && isRecord(subject.toolCall) && typeof subject.toolCall.toolCallId === "string" ? subject.toolCall as AcpTool : undefined;
      const id = crypto.randomUUID();
      const item = tool ?? { toolCallId: id, title: "title" in request ? request.title : "Permission request", kind: "other" };
      call(item);
      const answer = deferred<ApprovalOutcome>();
      const settleApproval = (decision?: { approved: boolean }) => {
        pending.delete(id);
        signal.removeEventListener("abort", abort);
        const choice = decision && (decision.approved ? allow : deny);
        answer.resolve(choice ? { outcome: { outcome: "selected", optionId: choice.optionId } } : cancelled);
        if (!tool) call({ ...item, status: choice && decision?.approved ? "completed" : "failed" });
      };
      const abort = () => settleApproval();
      signal.addEventListener("abort", abort, { once: true });
      pending.set(id, settleApproval);
      run.emit({
        type: "tool-approval-request", approvalId: id, toolCallId: item.toolCallId,
        providerMetadata: approvalMetadata(allow ? ["allow", "deny"] : ["deny"], !deny),
      });
      return answer.promise;
    },
    async approve({ approvalId, approved }: { approvalId: string; approved: boolean }) {
      pending.get(approvalId)?.({ approved });
    },
  };
}
