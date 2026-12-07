// Lets the Agent SDK's browser `query()` drive a CLI in a sandbox: a `ws://sandbox/<n>` socket is that process (stdin/stdout lines are frames).
import { messageOf } from "../lib/errors";
import { joinCommand, lines, type SandboxSession, type WritableProcess } from "./sandbox";

type Launch = { sandbox: SandboxSession; command: string; cwd?: string; stderr?: (data: string) => void };

const prefix = "ws://sandbox/";
const launches = new Map<string, Launch>();
let next = 0;

/**
 * Runs `open`, which calls the Agent SDK's `query({ websocket })` with the options it is given, so the CLI `argv` in
 * `sandbox` is what that query talks to. The SDK reads the global `WebSocket` and opens its socket inside `query()`,
 * so the global is the sandbox socket only for that synchronous call. The SDK reads `WebSocket.OPEN` later, which is the runtime's 1 too.
 */
export function withSandboxSocket<T>(
  { sandbox, argv, cwd, stderr }: { sandbox: SandboxSession; argv: string[]; cwd?: string; stderr?: (data: string) => void },
  open: (websocket: { url: string }) => T,
): T {
  const id = String(next++);
  launches.set(id, { sandbox, command: joinCommand(argv), cwd, stderr });
  const native: unknown = Reflect.get(globalThis, "WebSocket");
  Reflect.set(globalThis, "WebSocket", SandboxSocket);
  try {
    return open({ url: prefix + id });
  } finally {
    Reflect.set(globalThis, "WebSocket", native);
    launches.delete(id); // unused if the SDK never connected
  }
}

const states = { connecting: 0, open: 1, closing: 2, closed: 3 };

class SandboxSocket {
  readyState: number = states.connecting;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onerror?: (event: unknown) => void;
  onclose?: (event: { code: number; reason: string }) => void;
  #process?: WritableProcess;
  #stdin?: WritableStreamDefaultWriter<Uint8Array>;

  constructor(url: string) {
    const id = url.slice(prefix.length);
    const launch = launches.get(id);
    if (!launch) throw new Error(`No sandbox for ${url}`);
    launches.delete(id);
    this.#start(launch);
  }

  async #start({ sandbox, command, cwd, stderr }: Launch) {
    try {
      const child = (this.#process = await sandbox.spawn({ command, workingDirectory: cwd, stdin: true }));
      this.#stdin = child.stdin.getWriter();
      this.readyState = states.open;
      this.onopen?.();
      let tail = "";
      const errors = child.stderr.pipeThrough(new TextDecoderStream()).pipeTo(
        new WritableStream({ write: (text) => ((tail = (tail + text).slice(-2000)), stderr?.(text)) }),
      );
      // The SDK splits frames on newlines itself, so each line keeps its own.
      for await (const line of lines(child.stdout)) this.onmessage?.({ data: `${line}\n` });
      const [{ exitCode }] = await Promise.all([child.wait(), errors]);
      this.#closed(exitCode === 0 ? 1000 : 1011, exitCode === 0 ? "" : tail.trim() || `exited with ${exitCode}`);
    } catch (error) {
      this.onerror?.(error);
      this.#closed(1011, messageOf(error));
    }
  }

  #closed(code: number, reason: string) {
    this.readyState = states.closed;
    this.onclose?.({ code, reason });
  }

  send(data: string) {
    this.#stdin?.write(new TextEncoder().encode(data.endsWith("\n") ? data : `${data}\n`));
  }

  close() {
    if (this.readyState === states.closed) return;
    this.readyState = states.closing;
    this.#process?.kill();
  }
}
