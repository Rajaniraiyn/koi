// A `codex app-server` over JSON-RPC on a sandbox's stdio, one per sandbox, and what it says of itself.
import type { ClientRequest, InitializeResponse, ServerNotification, ServerRequest } from "./codex-protocol";
import type { GetAccountResponse, ModelListResponse, SkillsListResponse, ThreadCompactStartResponse, ThreadResumeResponse, ThreadStartResponse, ThreadUnsubscribeResponse, TurnInterruptResponse, TurnStartResponse, TurnSteerResponse } from "./codex-protocol/v2";
import type { Health } from "./define";
import { lines, type SandboxSession } from "./sandbox";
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
  message.method === "turn/completed" ? message.params.turn.id : message.params && "turnId" in message.params ? message.params.turnId : undefined;

/** One `codex app-server` per sandbox, shared by its sessions until it exits (or fails to start); the next use starts another. */
const servers = new WeakMap<SandboxSession, Promise<Server>>();

export function server(sandbox: SandboxSession) {
  const known = servers.get(sandbox);
  if (known) return known;
  const started = connect(sandbox);
  servers.set(sandbox, started);
  const forget = () => void (servers.get(sandbox) === started && servers.delete(sandbox));
  started.then((codex) => codex.exited.then(forget), forget);
  return started;
}

export const codexExited = "Codex stopped unexpectedly. Retry resumes the conversation.";

/** What Codex answers about a thread it does not have: not loaded on this server (`turn/start`), or never saved, as a thread with no turn yet is not (`thread/resume`). */
export const notLoaded = (error: unknown) => error instanceof Error && error.message.startsWith("thread not found:");
export const neverSaved = (error: unknown) => error instanceof Error && error.message.startsWith("no rollout found");

async function connect(sandbox: SandboxSession) {
  const child = await sandbox.spawn({ command: "codex app-server", stdin: true });
  const stdin = child.stdin.getWriter();
  const pending = new Map<number, { resolve(result: unknown): void; reject(error: Error): void }>();
  const threads = new Map<string, (message: Incoming) => void>();
  let next = 0;
  /** Set once the server is gone: it exited, or takes no more input. */
  let gone = false;
  const { promise: exited, resolve: exit } = deferred<void>();
  /** The server is gone: what waits on it fails, and so does what asks it later. */
  const end = () => {
    if (gone) return;
    gone = true;
    pending.forEach(({ reject }) => reject(new Error(codexExited)));
    pending.clear();
    exit();
    void child.kill();
  };
  // A server that takes no more input is gone, as one that exited.
  const write = (message: object) => void stdin.write(new TextEncoder().encode(`${JSON.stringify(message)}\n`)).catch(end);

  const request = <M extends Method>(method: M, params: Params<M>) =>
    new Promise<Responses[M]>((resolve, reject) => {
      if (gone) return reject(new Error(codexExited));
      const id = next++;
      pending.set(id, { resolve, reject });
      write({ id, method, params });
    });

  (async () => {
    for await (const line of lines(child.stdout)) {
      const message: Incoming | Reply = JSON.parse(line);
      if ("method" in message) {
        // A spawned agent's thread is its parent's news: the parent's session takes it on.
        const threadId =
          message.method === "thread/started" ? message.params.thread.parentThreadId
          : message.params && "threadId" in message.params ? message.params.threadId
          : null;
        if (threadId) threads.get(threadId)?.(message);
        continue;
      }
      const reply = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reply?.reject(new Error(message.error.message));
      else reply?.resolve(message.result);
    }
  })().then(end, end);

  const initialized = await request("initialize", { clientInfo: { name: "koi", title: "Koi", version: "0.1.0" }, capabilities: null });
  write({ method: "initialized" });
  return {
    /** The server's `codex_cli_rs/<version> (...)` user agent. */
    userAgent: initialized.userAgent,
    /** Resolves once the server is gone: every thread opened on it is gone with it. */
    exited,
    request,
    respond: (id: ServerRequest["id"], result: object) => write({ id, result }),
    reject: (id: ServerRequest["id"], message: string) => write({ id, error: { code: -32601, message } }),
    listen(threadId: string, listener: (message: Incoming) => void) {
      threads.set(threadId, listener);
      return () => threads.delete(threadId);
    },
  };
}
export type Server = Awaited<ReturnType<typeof connect>>;


/** The app-server's `initialize` user agent and `account/read`: nothing billed. */
export async function health(sandbox: SandboxSession): Promise<Health> {
  let codex: Server;
  try {
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out")), 10_000));
    codex = await Promise.race([server(sandbox), timeout]);
  } catch {
    return { installed: false, message: "Install Codex: npm install -g @openai/codex" };
  }
  const version = codex.userAgent.match(/\/([\w.+-]+)/)?.[1];
  const { account, requiresOpenaiAuth } = await codex.request("account/read", {});
  const signedIn = account !== null || !requiresOpenaiAuth;
  return { installed: true, version, signedIn, message: signedIn ? "Ready" : "Sign in: run `codex login` in a terminal" };
}
