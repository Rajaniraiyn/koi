import { z } from "zod";
import { adapterTurn, defineHarness, emptyUsage, noHostTools, promptContent, startTurn, type AdapterTurn, type Emit, type HarnessModel, type SlashCommand } from "./define";
import { choicesOf, connectAcp, isSelect, optionId, type AcpOption, type AcpPermission, type AcpProfile, type AcpSession, type AcpTool, type AcpUpdate, type AcpVersion } from "./acp-connection";
import type { HarnessOption, NativeOption } from "./settings";
import type { SandboxSession } from "./sandbox";
import { deferred } from "../lib/deferred";
import { messageOf } from "../lib/errors";

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const lifecycleStateSchema = z.object({ sessionId: z.string().optional() });
type Profile = AcpProfile & { options?: readonly HarnessOption[]; modelOption?: string };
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
  const probes = new WeakMap<SandboxSession, Map<string, Promise<Probe>>>();
  type Probe = { models: HarnessModel[]; options: NativeOption[]; commands: SlashCommand[] };

  async function probe(sandbox: SandboxSession, cwd: string): Promise<Probe> {
    const connection = await connectAcp(profile, sandbox, cwd, { update() {}, permission: async () => cancelled });
    const timer = setTimeout(connection.close, 6_000);
    try {
      const snapshot = await connection.setup();
      await connection.deleteProbe?.(snapshot.sessionId).catch(() => {});
      const options = snapshot.configOptions ?? [];
      const model = modelOf(options, profile);
      const legacy = "models" in snapshot ? snapshot.models : undefined;
      const modes: NativeOption[] = "modes" in snapshot && snapshot.modes && !options.some((item) => item.category === "mode")
        ? [{ id: "acp-mode", category: "mode", label: "Mode", kind: "choice", value: snapshot.modes.currentModeId,
            choices: snapshot.modes.availableModes.map(({ id, name, description }) => ({ id, label: name, detail: description ?? undefined })) }]
        : [];
      return {
        models: model ? choicesOf(model).map(({ value, name, description }) => ({ id: value, label: name, description: description ?? undefined, isDefault: value === model.currentValue }))
          : legacy?.availableModels.map(({ modelId, name, description }) => ({ id: modelId, label: name, description: description ?? undefined, isDefault: modelId === legacy.currentModelId })) ?? [],
        options: [...controls(options).filter((option) => !model || option.id !== optionId(model)), ...modes],
        commands: "availableCommands" in snapshot ? (snapshot.availableCommands ?? []).flatMap((cmd) => "name" in cmd && typeof cmd.name === "string" ? [{ name: cmd.name, description: cmd.description ?? undefined, kind: "command" as const }] : []) : [],
      };
    } finally {
      clearTimeout(timer);
      connection.close();
    }
  }

  function discover(sandbox: SandboxSession, cwd: string) {
    const cache = probes.get(sandbox) ?? new Map<string, Promise<Probe>>();
    probes.set(sandbox, cache);
    const existing = cache.get(cwd);
    if (existing) return existing;
    const pending = probe(sandbox, cwd);
    cache.set(cwd, pending);
    void pending.catch(() => cache.delete(cwd));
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
    let legacyMode: Extract<NativeOption, { kind: "choice" }> | undefined;
    let closed = false;
    let active: ReturnType<typeof turn> | undefined;
    let settling: Promise<void> | undefined;
    const originalValues = new Map<string, string | boolean>();
    const applied = new Set<string>();

    function publish() {
      const model = modelOf(config, profile);
      events.options([...controls(config).filter((option) => !model || option.id !== optionId(model)), ...(legacyMode && !config.some((item) => item.category === "mode") ? [legacyMode] : [])]);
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
      } else active?.update(part);
    }

    async function open() {
      const current = await connectAcp(profile, start.sandboxSession, start.sessionWorkDir, {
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
        if ("modes" in setup && setup.modes) {
          legacyMode = { id: "acp-mode", label: "Mode", category: "mode", kind: "choice", value: setup.modes.currentModeId,
            choices: setup.modes.availableModes.map(({ id, name, description }) => ({ id, label: name, detail: description ?? undefined })) };
        }
        for (const { id, value } of controls(config)) if (!originalValues.has(id)) originalValues.set(id, value);
        if (legacyMode && !originalValues.has(legacyMode.id)) originalValues.set(legacyMode.id, legacyMode.value);
        publish();
        void current.closed.then(() => {
          if (connection !== current) return;
          connection = undefined;
          opened = undefined;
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
            await current.setLegacyModel(sessionId, nextModel);
            legacyModel = nextModel;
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
          setLegacyModel: (modelId) => current.setLegacyModel(sessionId, modelId), extension: current.extension,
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
        const completed = (async () => {
          const response = await current.prompt(sessionId, prompt, profile.promptMeta?.(options));
          if ("stopReason" in response) working.end(response.stopReason);
          else working.acknowledge(response.messageId);
          await working.settled;
        })().catch(working.fail).finally(() => {
          if (active === working) active = undefined;
          if (settling === completed) settling = undefined;
        });
        settling = completed;
        run.onStop(() => {
          working.cancelApprovals();
          void current.cancel(sessionId).catch(working.fail);
          // A peer that never settles a cancelled prompt cannot receive another turn safely.
          const timer = setTimeout(current.close, 5_000);
          void completed.finally(() => clearTimeout(timer));
        });
        return { done: run.done, submitToolApproval: working.approve, submitToolResult: noHostTools };
      },
      state: () => ({ sessionId: nativeId }),
      close() {
        closed = true;
        active?.fail(new Error("ACP session closed."));
        connection?.close();
      },
    };
  }, {
    supportsBuiltinToolApprovals: true,
    supportsSessionApprovals: false,
    lifecycleStateSchema,
    options: profile.options,
    discoverOptions: async (sandbox, cwd) => (await discover(sandbox, cwd)).options.filter(({ id }) => !profile.options?.some((option) => option.id === id)),
    models: async (sandbox, cwd) => cwd ? (await discover(sandbox, cwd)).models : [],
    commands: async (sandbox, cwd) => (await discover(sandbox, cwd)).commands,
    async health(sandbox, cwd) {
      if (!cwd) return { installed: false, message: profile.install };
      probes.delete(sandbox);
      try {
        const connection = await connectAcp(profile, sandbox, cwd, { update() {}, permission: async () => cancelled });
        connection.close();
        return { installed: true, version: connection.initial?.version, message: `ACP v${connection.version}` };
      } catch (error) {
        return { installed: false, message: `${profile.install} ${messageOf(error)}` };
      }
    },
  });
}

function turn(run: AdapterTurn, version: AcpVersion, profile: Profile) {
  const { promise: settled, resolve: settle } = deferred<void>();
  const tools = new Map<string, AcpTool>();
  const sentTools = new Map<string, string>();
  const chunks = new Map<string, { type: "text" | "reasoning"; text: string }>();
  const pending = new Map<string, (decision?: { approved: boolean }) => void>();
  const accepted = new Set<string>();
  let messageId: string | undefined;
  let foreground = false;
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
    settle();
  };
  const complete = () => {
    if (messageId && idle?.ids.has(messageId)) end(idle.reason, idle.error);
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
    end,
    acknowledge(id: string) { messageId = id; complete(); },
    fail(error: unknown) { cancelApprovals(); run.fail(error); settle(); },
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
      const subject = "subject" in request ? request.subject : undefined;
      const tool = "toolCall" in request ? request.toolCall : subject?.type === "tool_call" && isRecord(subject.toolCall) && typeof subject.toolCall.toolCallId === "string" ? subject.toolCall as AcpTool : undefined;
      const id = crypto.randomUUID();
      const item = tool ?? { toolCallId: id, title: "title" in request ? request.title : "Permission request", kind: "other" };
      call(item);
      const answer = deferred<ApprovalOutcome>();
      const settleApproval = (decision?: { approved: boolean }) => {
        pending.delete(id);
        signal.removeEventListener("abort", abort);
        // ACP allow_always may persist beyond this session.
        const choice = decision && request.options.find(({ kind }) => kind === (decision.approved ? "allow_once" : "reject_once"));
        answer.resolve(choice ? { outcome: { outcome: "selected", optionId: choice.optionId } } : cancelled);
        if (!tool) call({ ...item, status: choice && decision?.approved ? "completed" : "failed" });
      };
      const abort = () => settleApproval();
      signal.addEventListener("abort", abort, { once: true });
      pending.set(id, settleApproval);
      run.emit({ type: "tool-approval-request", approvalId: id, toolCallId: item.toolCallId });
      return answer.promise;
    },
    async approve({ approvalId, approved }: { approvalId: string; approved: boolean }) {
      pending.get(approvalId)?.({ approved });
    },
  };
}
