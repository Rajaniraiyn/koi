// Test helpers: waiting for a condition, and the echo harness.
import { signal } from "nsh";
import { expect } from "nsh/test";
import { defineHarness, finishTurn, noHostTools, promptContent, startTurn } from "../harness/define";
import type { LocalHost } from "../host";
import type { ChildStream } from "../native/child";
import { type Admit, type Channel, serve } from ".";
import type { Machine, MachineStore } from "./machine";
export { echoHarnesses } from "../harness/echo";

/**
 * Harnesses whose first turn fails (as a Codex turn did when its app-server exited) and whose later turns echo their
 * prompt and finish: what Retry is for. `prompts` lists every prompt the agent was given.
 */
export function failingOnce() {
  const prompts: string[] = [];
  const harness = defineHarness("flaky", () => ({
    async promptTurn(options) {
      const text = promptContent(options.prompt);
      prompts.push(typeof text === "string" ? text : "");
      const failing = prompts.length === 1;
      startTurn(options, "flaky");
      // A moment later, as an agent answers: a device following the turn sees it end.
      const done = new Promise<void>((resolve) => setTimeout(resolve, 20)).then(() => {
        if (failing) options.emit({ type: "error", error: new Error("Codex stopped unexpectedly. Retry resumes the conversation.") });
        else {
          options.emit({ type: "text-start", id: "t" });
          options.emit({ type: "text-delta", id: "t", delta: `echo: ${text}` });
          options.emit({ type: "text-end", id: "t" });
        }
        finishTurn(options.emit, failing ? { unified: "error", raw: "error" } : { unified: "stop", raw: "stop" });
      });
      return { done, submitToolApproval: async () => {}, submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }));
  return { harnesses: { "claude-code": { harness }, codex: { harness } }, prompts };
}

export const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(check()).toBe(true);
};

/** A list kept in memory: `saved` is every list set; the kept one loads at once, or when `load` is called with `later`. */
function memoryList<T>(kept: T[], later: boolean) {
  const value = signal<T[]>([]);
  const saved: T[][] = [];
  let load = () => {};
  const loaded = new Promise<void>((resolve) => (load = () => (value.set(kept), resolve())));
  if (!later) load();
  const store = Object.assign(() => value(), { set: (next: T[]) => (value.set(next), void saved.push(next)), loaded });
  return { store, saved, load };
}

/** Machines kept in memory (the registry's store). */
export const memoryMachines = (kept: Machine[] = [], later = false): ReturnType<typeof memoryList<Machine>> & { store: MachineStore } => memoryList(kept, later);

/**
 * A byte stream to a Koi serving `host` in line mode, as `ssh -W` to its koi-lan would be: what is written is split
 * into lines, the first the greeting (`greeting()`), the rest messages to `serve`; what it sends comes back as lines.
 * The connection is this machine's own (`local`), as one through SSH arrives on the far loopback. `exit` ends the stream.
 */
export function lineStream(host: LocalHost, admit: Admit, id = host.id) {
  const stdout = new Set<(line: string) => void>();
  const exits = new Set<(code: number | null) => void>();
  const messages = new Set<(text: string) => void>();
  const closes = new Set<() => void>();
  let buffer = "";
  let greeting: string | undefined;
  let exited = false;
  const exit = () => {
    if (exited) return;
    exited = true;
    queueMicrotask(() => {
      exits.forEach((listener) => listener(null));
      closes.forEach((listener) => listener());
    });
  };
  const far: Channel = {
    send: (text) => void (exited || queueMicrotask(() => text.split("\n").forEach((line) => stdout.forEach((listener) => listener(line))))),
    onMessage: (listener) => void messages.add(listener),
    onClose: (listener) => void closes.add(listener),
    close: exit,
  };
  serve(host, far, admit, { id, local: true });
  const stream: ChildStream = {
    onLine(which, listener) {
      if (which !== "stdout") return () => {};
      stdout.add(listener);
      return () => stdout.delete(listener);
    },
    onExit(listener) {
      if (exited) return listener(null), () => {};
      exits.add(listener);
      return () => exits.delete(listener);
    },
    write(text) {
      if (exited) return;
      buffer += text;
      for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        if (greeting === undefined) greeting = line;
        else queueMicrotask(() => messages.forEach((listener) => listener(line)));
      }
    },
    end() {},
    kill: exit,
  };
  return { stream, greeting: () => greeting, exit };
}
