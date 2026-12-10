import * as v1 from "@agentclientprotocol/sdk";
import * as v2 from "@agentclientprotocol/sdk/experimental/v2";
import type { JSONValue } from "@ai-sdk/provider";
import type { AcpMcpServer } from "./acp-mcp";
import type { SandboxSession } from "./sandbox";
import { provideStructuredClone } from "../upstream/structured-clone";

export type AcpVersion = 1 | 2;

type KnownUpdate<T> = T extends { sessionUpdate: infer U extends string }
  ? string extends U ? never : U extends `_${string}` ? never : T
  : never;
export type AcpUpdate = KnownUpdate<v1.SessionUpdate | v2.SessionUpdate>;
/** ACP keeps names starting with `_` for an agent's own methods and update kinds. */
const extensionMethod = (name: string): name is `_${string}` => name.startsWith("_");
/** An update of a kind the protocol names: Koi reads no agent's own kinds. */
const known = (update: v1.SessionUpdate | v2.SessionUpdate): update is AcpUpdate => !extensionMethod(update.sessionUpdate);
export type AcpOption = v1.SessionConfigOption | v2.SessionConfigOption;
export type AcpTool = Omit<v2.ToolCallUpdate, "content"> & { content?: (v1.ToolCallContent | v2.ToolCallContent)[] | null };
export type AcpPermission = v1.RequestPermissionRequest | v2.RequestPermissionRequest;
export type AcpElicitation = v1.CreateElicitationRequest | v2.CreateElicitationRequest;
export type AcpElicitationResponse = v1.CreateElicitationResponse & v2.CreateElicitationResponse;
export type AcpContent = Extract<v1.ContentBlock & v2.ContentBlock, { type: "text" | "image" | "resource_link" }>;

type Extensions = {
  request?(method: `_${string}`, params: unknown, context: { version: AcpVersion; signal: AbortSignal }): unknown;
  notification?(method: `_${string}`, params: unknown, version: AcpVersion): void;
};

/** Register the agent's stdio command and grant its executable in nsh.json.
 * Optional hooks receive the provider's raw ACP options and update extensions. */
export type AcpProfile = {
  id: string;
  /** Whether the agent may ask the user forms (`elicitation/create`): advertised to it on connections that handle them. Default: yes, in both protocol versions. */
  elicitation?: boolean;
  command: readonly [executable: string, ...args: string[]];
  protocol?: AcpVersion;
  install: string;
  /** Provider-defined session and turn metadata. Typed from the ACP SDK for both wire versions. */
  session?: Omit<v1.NewSessionRequest & v2.NewSessionRequest, "cwd">;
  promptMeta?: (options: import("./define").PromptTurnOptions) => Record<string, unknown> | undefined;
  configure?: (session: AcpSession, options: import("./define").PromptTurnOptions) => Promise<void>;
  update?: (update: v1.SessionUpdate | v2.SessionUpdate, emit: import("./define").Emit) => boolean | void;
  extensions?: Extensions;
};

type Handlers = {
  update(sessionId: string, update: AcpUpdate): void;
  permission(params: AcpPermission, signal: AbortSignal): Promise<v1.RequestPermissionResponse>;
  /** Answers a form the agent asks. Absent: the connection takes none, and does not say it can (a probe asks no one). */
  elicitation?(params: AcpElicitation, signal: AbortSignal): Promise<AcpElicitationResponse>;
};

type LegacyModels = { currentModelId: string; availableModels: { modelId: string; name: string; description?: string | null }[] };
type LegacySetup = { models?: LegacyModels | null };
type LegacyModelResult = { configOptions?: v1.SessionConfigOption[] | null };

export type AcpSession = {
  id: string;
  version: AcpVersion;
  config(): readonly AcpOption[];
  setOption(id: string, value: string | boolean): Promise<void>;
  setLegacyModel(modelId: string): Promise<void>;
  setCustomOption?(id: string, type: `_${string}`, value: JSONValue): Promise<void>;
  extension<Result = unknown>(method: `_${string}`, params: unknown): Promise<Result>;
};

// Use the same POSIX argument quoting for the local sandbox and SSH.
const quote = (argument: string) => "'" + argument.replaceAll("'", "'\\''") + "'";

const info = { name: "koi", version: "0.1.0" };

export function connectAcp(profile: AcpProfile, sandbox: SandboxSession, cwd: string, handlers: Handlers, preferred: AcpVersion = 2) {
  const connect = async (version: AcpVersion) => {
    const child = await sandbox.spawn({ command: profile.command.map(quote).join(" "), workingDirectory: cwd, stdin: true });
    // The protocol lives on stdout. Drain stderr even when the UI has no console open.
    void child.stderr.pipeTo(new WritableStream()).catch(() => {});
    const close = () => void Promise.resolve(child.kill()).catch(() => {});
    const timer = setTimeout(close, 6_000);
    const extension = (method: string, params: unknown, signal: AbortSignal) => {
      if (extensionMethod(method) && profile.extensions?.request) return profile.extensions.request(method, params, { version, signal });
      throw v1.RequestError.methodNotFound(method);
    };
    const notification = (method: string, params: unknown) => {
      if (extensionMethod(method)) profile.extensions?.notification?.(method, params, version);
    };
    // Both versions name form elicitation the same way: a capability the client advertises once it can show forms.
    const elicitation = profile.elicitation !== false && handlers.elicitation ? { elicitation: { form: {} } } : {};
    const ask = (params: AcpElicitation, signal: AbortSignal): Promise<AcpElicitationResponse> =>
      handlers.elicitation?.(params, signal) ?? Promise.resolve({ action: "decline" });
    try {
      if (version === 2) {
        // ACP v2 clones JSON-RPC initialization records.
        provideStructuredClone();
        const connection = new v2.ClientApp()
          .onNotification("session/update", ({ params }) => { if (known(params.update)) handlers.update(params.sessionId, params.update); })
          .onRequest("session/request_permission", ({ params, signal }) => handlers.permission(params, signal))
          .onRequest("elicitation/create", ({ params, signal }) => ask(params, signal))
          .onRequest("*", ({ method, params, signal }) => extension(method, params, signal))
          .onNotification("*", ({ method, params }) => notification(method, params))
          .connect(v2.ndJsonStream(child.stdin, child.stdout));
        const { agent } = connection;
        const initial = await agent.request("initialize", { protocolVersion: 2, info, capabilities: elicitation });
        if (initial.protocolVersion !== 2) throw new Error(`Unsupported ACP version ${initial.protocolVersion} on the v2 connection.`);
        return {
          version, initial: initial.info, image: Boolean(initial.capabilities?.session?.prompt?.image),
          mcpHttp: Boolean(initial.capabilities?.session?.mcp?.http),
          audio: Boolean(initial.capabilities?.session?.prompt?.audio), closed: connection.closed,
          close: () => { connection.close(); close(); },
          deleteProbe: initial.capabilities?.session?.delete ? (sessionId: string) => agent.request("session/delete", { sessionId }) : undefined,
          setup: async (resume?: string, mcpServers: readonly AcpMcpServer[] = []) => resume
            ? { ...await agent.request("session/resume", { ...profile.session, cwd, sessionId: resume, mcpServers: [...(profile.session?.mcpServers ?? []), ...mcpServers] }), sessionId: resume }
            : agent.request("session/new", { ...profile.session, cwd, mcpServers: [...(profile.session?.mcpServers ?? []), ...mcpServers] }),
          prompt: (sessionId: string, prompt: AcpContent[], _meta?: Record<string, unknown>) =>
            agent.request("session/prompt", { sessionId, prompt, _meta }),
          cancel: (sessionId: string) => agent.notify("session/cancel", { sessionId }),
          setOption: (sessionId: string, configId: string, value: string | boolean) => typeof value === "boolean"
            ? agent.request("session/set_config_option", { sessionId, configId, type: "boolean", value })
            : agent.request("session/set_config_option", { sessionId, configId, type: "id", value }),
          setCustomOption: (sessionId: string, configId: string, type: `_${string}`, value: JSONValue) =>
            agent.request("session/set_config_option", { sessionId, configId, type, value }),
          setLegacyModel: async (_sessionId: string, _modelId: string) => { throw new Error("This agent does not advertise a model selector."); },
          setMode: async (_sessionId: string, _modeId: string) => { throw new Error("This agent does not advertise a mode selector."); },
          extension: <Result>(method: `_${string}`, params: unknown) => agent.request<Result>(method, params),
        } as const;
      }
      const connection = new v1.ClientApp()
        .onNotification("session/update", ({ params }) => { if (known(params.update)) handlers.update(params.sessionId, params.update); })
        .onRequest("session/request_permission", ({ params, signal }) => handlers.permission(params, signal))
        .onRequest("elicitation/create", ({ params, signal }) => ask(params, signal))
        .onRequest("*", ({ method, params, signal }) => extension(method, params, signal))
        .onNotification("*", ({ method, params }) => notification(method, params))
        .connect(v1.ndJsonStream(child.stdin, child.stdout));
      const { agent } = connection;
      const initial = await agent.request<v1.InitializeResponse>("initialize", {
        protocolVersion: 1, clientInfo: info, clientCapabilities: { session: { configOptions: { boolean: {} } }, ...elicitation },
      });
      if (initial.protocolVersion !== 1) throw new Error(`Unsupported ACP version ${initial.protocolVersion}.`);
      return {
        version, initial: initial.agentInfo, image: initial.agentCapabilities?.promptCapabilities?.image === true,
        mcpHttp: initial.agentCapabilities?.mcpCapabilities?.http === true,
        audio: initial.agentCapabilities?.promptCapabilities?.audio === true, closed: connection.closed,
        close: () => { connection.close(); close(); },
        deleteProbe: initial.agentCapabilities?.sessionCapabilities?.delete ? (sessionId: string) => agent.request("session/delete", { sessionId }) : undefined,
        setup: async (resume?: string, mcpServers: readonly AcpMcpServer[] = []): Promise<(v1.LoadSessionResponse | v1.NewSessionResponse) & LegacySetup & { sessionId: string }> => resume
          ? { ...await agent.request<v1.LoadSessionResponse & LegacySetup>(
            initial.agentCapabilities?.sessionCapabilities?.resume ? "session/resume" : "session/load",
            { ...profile.session, cwd, sessionId: resume, mcpServers: [...(profile.session?.mcpServers ?? []), ...mcpServers] },
          ), sessionId: resume }
          : await agent.request("session/new", { ...profile.session, cwd, mcpServers: [...(profile.session?.mcpServers ?? []), ...mcpServers] }),
        prompt: (sessionId: string, prompt: AcpContent[], _meta?: Record<string, unknown>) =>
          agent.request("session/prompt", { sessionId, prompt, _meta }),
        cancel: (sessionId: string) => agent.notify("session/cancel", { sessionId }),
        setOption: (sessionId: string, configId: string, value: string | boolean) => typeof value === "boolean"
          ? agent.request("session/set_config_option", { sessionId, configId, type: "boolean", value })
          : agent.request("session/set_config_option", { sessionId, configId, value }),
          setLegacyModel: (sessionId: string, modelId: string) =>
            agent.request<LegacyModelResult | null>("session/set_model", { sessionId, modelId }),
        setMode: async (sessionId: string, modeId: string) => { await agent.request("session/set_mode", { sessionId, modeId }); },
        extension: <Result>(method: `_${string}`, params: unknown) => agent.request<Result>(method, params),
      } as const;
    } catch (error) {
      close();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };
  if (profile.protocol) return connect(profile.protocol);
  // A known v1 agent can reconnect directly with the v1 initialization shape.
  return connect(preferred).catch(() => connect(preferred === 2 ? 1 : 2));
}

export type AcpConnection = Awaited<ReturnType<typeof connectAcp>>;

export const optionId = (option: AcpOption) => "configId" in option ? option.configId : option.id;
export type SelectOption = Extract<AcpOption, { type: "select" }>;
export const isSelect = (option: AcpOption): option is SelectOption =>
  option.type === "select" && "options" in option && Array.isArray(option.options);
export const choicesOf = (option: SelectOption) =>
  option.options.flatMap<{ value: string; name: string; description?: string | null; group?: string }>((entry) => "options" in entry ? entry.options.map((choice) => ({ ...choice, group: entry.name })) : [{ ...entry, group: undefined }]);
