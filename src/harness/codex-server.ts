// A `codex app-server` over JSON-RPC on a sandbox's stdio, and what it says of itself.
import type { ClientRequest, InitializeResponse, ServerNotification, ServerRequest } from "./codex-protocol";
import type { GetAccountResponse, ModelListResponse, SkillsListResponse, ThreadArchiveResponse, ThreadCompactStartResponse, ThreadResumeResponse, ThreadUnarchiveResponse, ThreadStartResponse, ThreadUnsubscribeResponse, TurnInterruptResponse, TurnStartResponse, TurnSteerResponse } from "./codex-protocol/v2";
import type { Health } from "./define";
import { joinCommand, lines, type SandboxSession } from "./sandbox";
import { apiBaseURLSchema, type HarnessOption, type HarnessOptions, optionSchema } from "./settings";
import { deferred } from "../lib/deferred";

type Params<M extends Method> = Extract<ClientRequest, { method: M }>["params"];
export type Incoming = ServerNotification | ServerRequest;
type Reply = { id: number; result?: unknown; error?: { message: string } };
// The protocol has no map from method to response.
type Responses = {
  initialize: InitializeResponse;
  "thread/start": ThreadStartResponse;
  "thread/resume": ThreadResumeResponse;
  "thread/unsubscribe": ThreadUnsubscribeResponse;
  "thread/archive": ThreadArchiveResponse;
  "thread/unarchive": ThreadUnarchiveResponse;
  "thread/compact/start": ThreadCompactStartResponse;
  "turn/start": TurnStartResponse;
  "turn/steer": TurnSteerResponse;
  "turn/interrupt": TurnInterruptResponse;
  "model/list": ModelListResponse;
  "skills/list": SkillsListResponse;
  "account/read": GetAccountResponse;
};
type Method = keyof Responses & ClientRequest["method"];
export const turnIdOf = (message: Incoming) =>
  message.method === "turn/completed" || message.method === "turn/started" ? message.params.turn.id : message.params && "turnId" in message.params ? message.params.turnId : undefined;

const features = [
  { id: "appConnectors", key: "apps", label: "App connectors", detail: "Allow Codex to use supported ChatGPT apps and connectors." },
  { id: "browserUse", key: "browser_use", label: "Browser use", detail: "Allow Codex to use its native browser tools." },
  { id: "imageGeneration", key: "image_generation", label: "Image generation", detail: "Allow Codex to generate images with supported models." },
] as const;

export const codexFeatureOptions = features.map(({ id, label, detail }): HarnessOption => ({
  id, label, detail, kind: "switch", default: false, refreshCatalog: true,
}));

/**
 * Codex's own `model_auto_compact_token_limit`: the tokens at which it compacts the conversation by itself. Unset, the
 * model's own limit stands. TODO: the range is a guess (Codex documents none); the field is a whole number of tokens.
 */
export const autoCompactTokenLimitOption = {
  id: "autoCompactTokenLimit", label: "Auto-compact token limit", kind: "number", min: 10_000, max: 2_000_000,
  detail: "Tokens at which Codex compacts the conversation by itself. Leave blank for the model's own limit. A change restarts Codex's server before the next turn, which resumes the conversation from disk.",
} as const satisfies HarnessOption;

export function codexLaunchCommand(options?: HarnessOptions) {
  // Native config assignments also work on Codex releases that predate an individual feature flag.
  const args = features.flatMap(({ id, key }) => ["-c", `features.${key}=${options?.[id] === true}`]);
  const baseURL = apiBaseURLSchema.optional().parse(options?.apiBaseURL);
  if (baseURL) args.push("-c", `openai_base_url=${JSON.stringify(baseURL)}`);
  const autoCompact = optionSchema(autoCompactTokenLimitOption).optional().parse(options?.[autoCompactTokenLimitOption.id]);
  if (autoCompact !== undefined) args.push("-c", `model_auto_compact_token_limit=${autoCompact}`);
  return joinCommand(["codex", ...args, "app-server"]);
}

type Connection = { started: Promise<Server>; moved: Set<string> };
/** Sessions using the same launch settings share a native server. */
const servers = new WeakMap<SandboxSession, Map<string, Connection>>();

export function server(sandbox: SandboxSession, command: string, threadId?: string) {
  let connections = servers.get(sandbox);
  if (!connections) servers.set(sandbox, connections = new Map());
  const known = connections.get(command);
  if (known && (!threadId || !known.moved.has(threadId))) return known.started;
  // A thread that ran on a different server must resume from disk, even if this server
  // still has the thread loaded from before the settings changed.
  const moved = new Set<string>();
  const started = connect(sandbox, command, moved);
  connections.set(command, { started, moved });
  const forget = () => { if (connections.get(command)?.started === started) connections.delete(command); };
  started.then((codex) => codex.exited.then(forget), forget);
  return started;
}

export const codexExited = "Codex stopped unexpectedly. Retry resumes the conversation.";

/** What Codex answers about a thread it does not have: not loaded on this server (`turn/start`), or never saved, as a thread with no turn yet is not (`thread/resume`). */
export const notLoaded = (error: unknown) => error instanceof Error && error.message.startsWith("thread not found:");
export const neverSaved = (error: unknown) => error instanceof Error && error.message.startsWith("no rollout found");

async function connect(sandbox: SandboxSession, command: string, moved: Set<string>) {
  const child = await sandbox.spawn({ command, stdin: true });
  const stdin = child.stdin.getWriter();
  const pending = new Map<number, { resolve(result: unknown): void; reject(error: Error): void }>();
  const threads = new Map<string, (message: Incoming) => void>();
  let next = 0;
  /** Set once the server is gone: it exited, or takes no more input. */
  let gone = false;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const { promise: exited, resolve: exit } = deferred<void>();
  /** The server is gone: what waits on it fails, and so does what asks it later. */
  const end = () => {
    if (gone) return;
    gone = true;
    clearTimeout(idle);
    pending.forEach(({ reject }) => reject(new Error(codexExited)));
    pending.clear();
    exit();
    void child.kill();
  };
  // A server that takes no more input is gone, as one that exited.
  const write = (message: object) => void stdin.write(new TextEncoder().encode(`${JSON.stringify(message)}\n`)).catch(end);
  // Several launch configurations can coexist. Retire processes once they stop serving sessions.
  const park = () => {
    clearTimeout(idle);
    if (!gone && !threads.size && !pending.size) idle = setTimeout(end, 60_000);
  };

  const request = <M extends Method>(method: M, params: Params<M>) =>
    new Promise<Responses[M]>((resolve, reject) => {
      if (gone) return reject(new Error(codexExited));
      clearTimeout(idle);
      const id = next++;
      pending.set(id, { resolve, reject });
      write({ id, method, params });
    });

  (async () => {
    for await (const line of lines(child.stdout)) {
      const message: Incoming | Reply = JSON.parse(line);
      if ("method" in message) {
        if (message.method === "thread/closed") moved.delete(message.params.threadId);
        // A spawned agent's thread is its parent's news: the parent's session takes it on.
        const threadId =
          message.method === "thread/started" ? message.params.thread.parentThreadId
          : message.params && "threadId" in message.params ? message.params.threadId
          : null;
        const listener = threadId ? threads.get(threadId) : undefined;
        if (listener) listener(message);
        else if (message.method === "item/tool/call" || message.method === "item/tool/requestUserInput") {
          write({ id: message.id, error: { code: -32601, message: "This turn is unavailable." } });
        }
        continue;
      }
      const reply = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reply?.reject(new Error(message.error.message));
      else reply?.resolve(message.result);
      park();
    }
  })().then(end, end);

  const initialized = await request("initialize", { clientInfo: { name: "koi", title: "Koi", version: "0.1.0" }, capabilities: { experimentalApi: true, requestAttestation: false } });
  write({ method: "initialized" });
  return {
    /** The server's `codex_cli_rs/<version> (...)` user agent. */
    userAgent: initialized.userAgent,
    /** Resolves once the server is gone: every thread opened on it is gone with it. */
    exited,
    request,
    moveThread(threadId: string) {
      moved.add(threadId);
      return request("thread/unsubscribe", { threadId });
    },
    respond: (id: ServerRequest["id"], result: object) => write({ id, result }),
    reject: (id: ServerRequest["id"], message: string) => write({ id, error: { code: -32601, message } }),
    listen(threadId: string, listener: (message: Incoming) => void) {
      clearTimeout(idle);
      threads.set(threadId, listener);
      return () => {
        threads.delete(threadId);
        park();
      };
    },
  };
}
export type Server = Awaited<ReturnType<typeof connect>>;


/** The app-server's `initialize` user agent and `account/read`: nothing billed. */
export async function health(sandbox: SandboxSession, command: string): Promise<Health> {
  let codex: Server;
  try {
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out")), 10_000));
    codex = await Promise.race([server(sandbox, command), timeout]);
  } catch {
    return { installed: false, message: "Install Codex: npm install -g @openai/codex" };
  }
  const version = codex.userAgent.match(/\/([\w.+-]+)/)?.[1];
  const { account, requiresOpenaiAuth } = await codex.request("account/read", {});
  const signedIn = account !== null || !requiresOpenaiAuth;
  return { installed: true, version, signedIn, message: signedIn ? "Ready" : "Sign in: run `codex login` in a terminal" };
}
