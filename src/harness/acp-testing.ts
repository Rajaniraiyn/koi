// A fake ACP agent for tests: a sandbox whose spawned process speaks ACP over its stdio, answered by `peer`.
import type { SandboxSession, WritableProcess } from "./sandbox";

export type Rpc = { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown };
export type Peer = (message: Rpc, send: (message: Rpc) => void) => void;

export function acpSandbox(peer: Peer) {
  const requests: Rpc[] = [];
  let spawned = 0;
  let closed = 0;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const spawn = async (): Promise<WritableProcess> => {
    spawned++;
    let output!: ReadableStreamDefaultController<Uint8Array>;
    let resolveExit!: (status: { exitCode: number }) => void;
    const exit = new Promise<{ exitCode: number }>((resolve) => { resolveExit = resolve; });
    const stdout = new ReadableStream<Uint8Array>({ start: (controller) => { output = controller; } });
    const send = (message: Rpc) => output.enqueue(encoder.encode(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n"));
    let buffer = "";
    return {
      stdout,
      stderr: new ReadableStream<Uint8Array>({ start: (controller) => controller.close() }),
      stdin: new WritableStream<Uint8Array>({ write(bytes) {
        buffer += decoder.decode(bytes, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line) continue;
          const message: Rpc = JSON.parse(line);
          requests.push(message);
          peer(message, send);
        }
      } }),
      wait: () => exit,
      kill: async () => { closed++; resolveExit({ exitCode: 0 }); try { output.close(); } catch {} },
    };
  };
  return { sandbox: { spawn } as unknown as SandboxSession, requests, spawned: () => spawned, closed: () => closed };
}

export const profile = { id: "fixture", command: ["fixture", "acp"] as const, install: "Install the fixture." };
export const start = (sandboxSession: SandboxSession) => ({ sandboxSession, sessionId: "koi", sessionWorkDir: "/work" });
export const title = { name: "fixture", version: "1.2" };
