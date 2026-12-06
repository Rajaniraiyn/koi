// A subagent's run as a row, a chip and a panel say it: its name, status, steps,
// last step and how long it took, and the clocks that keep them current.
import { isTextUIPart, isToolUIPart } from "ai";
import { effect, signal } from "nsh";
import type { Host } from "../host";
import { type AgentPart, type SubagentRun, type SubagentStatus, statusOf, stepCalls } from "../host/messages";
import { look } from "./tool-views";

/** Seconds as T3 Code says them: "8s", "1m 05s", and past an hour "1h 15m". */
export const elapsed = (seconds: number) =>
  seconds < 60
    ? `${seconds}s`
    : seconds < 3600
      ? `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`
      : `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;

/** The time, once a second while `active` holds (a running subagent's elapsed time). */
export function ticking(active: () => boolean) {
  const now = signal(Date.now());
  effect(() => {
    if (!active()) return;
    const timer = setInterval(() => now.set(Date.now()), 1000);
    return () => clearInterval(timer);
  });
  return now;
}

/** One step of a subagent (or any part) in a line: a call's title, the first line of its words, or that it thought. */
export function stepTitle(part: AgentPart, workspace?: string) {
  // Words in a line, without their Markdown's marks.
  if (isTextUIPart(part)) return part.text.trim().split("\n", 1)[0].replace(/\*\*|__|`/g, "").replace(/^[#>\s]+/, "");
  if (part.type === "reasoning") return part.state === "streaming" ? "Thinking" : "Thought";
  if (isToolUIPart(part)) return look(part, workspace).title;
  return "";
}

/** A subagent's status as its row says it. */
export const subagentStates: Record<SubagentStatus, string> = { running: "Running…", done: "Done", failed: "Failed", stopped: "Stopped", background: "In the background" };

/** A run's facts: its name, steps, last step, and how long it took (or has taken, at `now`). */
export function runFacts(run: SubagentRun, live: boolean, now: number, workspace?: string) {
  const info = run.info;
  const status = statusOf(run, live);
  const calls = stepCalls(run).length;
  const steps = Math.max(calls, info?.usage?.toolUses ?? 0);
  const last = run.steps.findLast((part) => stepTitle(part, workspace));
  const input = run.call?.input;
  const given = (key: string) => {
    const value: unknown = typeof input === "object" && input !== null ? Reflect.get(input, key) : undefined;
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };
  const description = info?.description ?? given("description") ?? given("agentPath") ?? info?.prompt?.split("\n", 1)[0] ?? given("prompt")?.split("\n", 1)[0];
  const type = info?.agentType ?? given("subagent_type");
  const ms = info?.endedAt !== undefined ? info.endedAt - info.startedAt : status === "running" && info ? now - info.startedAt : info?.usage?.durationMs;
  return {
    status,
    name: description ?? type ?? "Subagent",
    type,
    steps,
    last: last ? stepTitle(last, workspace) : info?.summary,
    took: ms === undefined ? undefined : elapsed(Math.max(0, Math.floor(ms / 1000))),
  };
}
/** "3 steps". */
export const stepsSaid = (n: number) => `${n} step${n === 1 ? "" : "s"}`;
/** Whether `run`'s reply is still streaming. */
export const runLive = (scope: { host: Host; session: string }, run: SubagentRun) => {
  const chat = scope.host.chat(scope.session);
  return (chat.status === "streaming" || chat.status === "submitted") && chat.messages.at(-1)?.id === run.message.id;
};
