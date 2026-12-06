// Test helpers: waiting for a condition, and the echo harness.
import { signal } from "nsh";
import { expect } from "nsh/test";
import { defineHarness, finishTurn, noHostTools, promptContent, startTurn } from "../harness/define";
import type { Pairing, PairingStore } from "./paired";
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

/** Pairings kept in memory: `saved` is every list set; the kept ones load at once, or when `load` is called with `later`. */
export function memoryStore(kept: Pairing[] = [], later = false) {
  const value = signal<Pairing[]>([]);
  const saved: Pairing[][] = [];
  let load = () => {};
  const loaded = new Promise<void>((resolve) => (load = () => (value.set(kept), resolve())));
  if (!later) load();
  const store: PairingStore = Object.assign(() => value(), { set: (next: Pairing[]) => (value.set(next), void saved.push(next)), loaded });
  return { store, saved, load };
}
