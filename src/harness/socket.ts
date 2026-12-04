// Lets the Agent SDK's browser `query()` drive a CLI inside an AI SDK sandbox:
// a `ws://sandbox/<n>` WebSocket is that process, its stdin and stdout lines
// the frames. Every other URL still opens a real WebSocket.
import type { Experimental_SandboxSession as SandboxSession, Experimental_WritableSandboxProcess as Process } from "@ai-sdk/provider-utils";
import { joinCommand, lines } from "./sandbox";

type Launch = { sandbox: SandboxSession; command: string; cwd?: string; stderr?: (data: string) => void };

const prefix = "ws://sandbox/";
const launches = new Map<string, Launch>();
const scope = globalThis as unknown as { WebSocket?: new (url: string) => object };
const NativeWebSocket = scope.WebSocket;
let next = 0;

/** A `query({ websocket: { url } })` URL that runs `argv` in `sandbox` when the SDK connects. */
export function sandboxSocketUrl(sandbox: SandboxSession, argv: string[], cwd?: string, stderr?: (data: string) => void) {
  const id = String(next++);
  launches.set(id, { sandbox, command: joinCommand(argv), cwd, stderr });
  return prefix + id;
}

class SandboxSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = SandboxSocket.CONNECTING;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onerror?: (event: unknown) => void;
  onclose?: (event: { code: number; reason: string }) => void;
  #process?: Process;
  #stdin?: WritableStreamDefaultWriter<Uint8Array>;

  constructor(url: string) {
    const id = url.slice(prefix.length);
    const launch = url.startsWith(prefix) ? launches.get(id) : undefined;
    if (!launch) {
      if (!NativeWebSocket) throw new Error(`No WebSocket for ${url}`);
      return new NativeWebSocket(url) as SandboxSocket;
    }
    launches.delete(id);
    this.#start(launch);
  }

  async #start({ sandbox, command, cwd, stderr }: Launch) {
    try {
      const child = (this.#process = await sandbox.spawn({ command, workingDirectory: cwd, stdin: true }));
      this.#stdin = child.stdin.getWriter();
      this.readyState = SandboxSocket.OPEN;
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
      this.#closed(1011, String(error));
    }
  }

  #closed(code: number, reason: string) {
    this.readyState = SandboxSocket.CLOSED;
    this.onclose?.({ code, reason });
  }

  send(data: string) {
    this.#stdin?.write(new TextEncoder().encode(data.endsWith("\n") ? data : `${data}\n`));
  }

  close() {
    if (this.readyState === SandboxSocket.CLOSED) return;
    this.readyState = SandboxSocket.CLOSING;
    this.#process?.kill();
  }
}

scope.WebSocket = SandboxSocket;
