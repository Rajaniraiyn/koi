import { signal } from "nsh";
import { expect } from "nsh/test";
import { defineHarness, finishTurn, noHostTools, promptContent, startTurn } from "../harness/define";
import type { LocalHost, SessionInfo } from "../host";
import { deferred } from "../lib/deferred";
import { sleep } from "../lib/sleep";
import type { ChildStream } from "../native/child";
import { type Admit, type Channel, serve } from ".";
import { loopback } from "./loopback";
import type { Machine, MachineStore } from "./machine";
export { echoHarnesses } from "../harness/echo";

/** Harnesses whose first turn fails and later turns echo their prompt. `prompts` lists every prompt given. */
export function failingOnce() {
  const prompts: string[] = [];
  const harness = defineHarness("flaky", () => ({
    async promptTurn(options) {
      const text = promptContent(options.prompt);
      prompts.push(typeof text === "string" ? text : "");
      const failing = prompts.length === 1;
      startTurn(options, "flaky");
      // Delayed so a following device sees the turn end.
      const done = sleep(20).then(() => {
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
  for (let i = 0; i < 200 && !check(); i++) await sleep(10);
  expect(check()).toBe(true);
};

/** `saved` is every list set; loads at once, or on `load` when `later`. */
function memoryList<T>(kept: T[], later: boolean) {
  const value = signal<T[]>([]);
  const saved: T[][] = [];
  const { promise: loaded, resolve } = deferred<void>();
  const load = () => (value.set(kept), resolve());
  if (!later) load();
  const store = Object.assign(() => value(), { set: (next: T[]) => (value.set(next), void saved.push(next)), loaded });
  return { store, saved, load };
}

export const memoryMachines = (kept: Machine[] = [], later = false): ReturnType<typeof memoryList<Machine>> & { store: MachineStore } => memoryList(kept, later);

/** A line-mode stream to a Koi serving `host`, as `ssh -W` to its koi-lan would be: the first line written is the greeting, the rest go to `serve` as local messages. `exit` ends it. */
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

/** What a frame is called in `Wire`: an event's name, `reply` for a call's answer. */
export type Frame = { name: string; bytes: number };

/** A loopback that counts what the host writes: `frames` has every frame, in order, with its UTF-8 size. */
export function countingLoopback() {
  const [here, there] = loopback();
  const frames: Frame[] = [];
  const server: Channel = {
    ...here,
    send(text) {
      const json: unknown = JSON.parse(text);
      const name = json && typeof json === "object" && "event" in json && typeof json.event === "string" ? json.event : "reply";
      frames.push({ name, bytes: new TextEncoder().encode(text).length });
      return here.send(text);
    },
  };
  return { server, client: there, frames };
}

/** `count` sessions of a host's own shape, in `workspaces` workspaces, newest first. */
export function syntheticSessions(count: number, workspaces = 20): SessionInfo[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `session-${index}`,
    workspace: `/work/project-${index % workspaces}`,
    agent: "claude-code",
    title: `Session ${index} in project ${index % workspaces}`,
    status: "ready",
    waiting: false,
    hasMessages: true,
    permissionMode: "default",
    updated: count - index,
    queue: [],
  }));
}
