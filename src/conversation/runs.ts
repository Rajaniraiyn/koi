import { isTextUIPart, isToolUIPart } from "ai";
import { busy, type Host } from "../host";
import { type AgentPart, type SubagentRun, type SubagentStatus, statusOf, stepCalls } from "../host/messages";
import { second } from "../ui/ticker";
import { look } from "./tool-views";

/** "8s", "1m 05s", "1h 15m". */
export const elapsed = (seconds: number) =>
  seconds < 60
    ? `${seconds}s`
    : seconds < 3600
      ? `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`
      : `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;

/** The time, refreshed each second while `active` holds, and the time it is read at otherwise. */
export const ticking = (active: () => boolean) => () => (active() ? second() : Date.now());

export function stepTitle(part: AgentPart, workspace?: string) {
  if (isTextUIPart(part)) return part.text.trim().split("\n", 1)[0].replace(/\*\*|__|`/g, "").replace(/^[#>\s]+/, "");
  if (part.type === "reasoning") return part.state === "streaming" ? "Thinking" : "Thought";
  if (isToolUIPart(part)) return look(part, workspace).title;
  return "";
}

export const subagentStates: Record<SubagentStatus, string> = { running: "Running…", done: "Done", failed: "Failed", stopped: "Stopped", lost: "Connection lost" };

export function runFacts(run: SubagentRun, live: boolean, now: () => number, workspace?: string) {
  const info = run.info;
  const status = statusOf(run, live);
  const calls = stepCalls(run).length;
  const steps = Math.max(calls, info?.usage?.toolUses ?? 0);
  const input = run.call?.input;
  const given = (key: string) => {
    const value: unknown = typeof input === "object" && input !== null ? Reflect.get(input, key) : undefined;
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };
  const description = info?.description ?? given("description") ?? given("agentPath") ?? info?.prompt?.split("\n", 1)[0] ?? given("prompt")?.split("\n", 1)[0];
  const type = info?.agentType ?? given("subagent_type");
  return {
    status,
    name: description ?? type ?? "Subagent",
    type,
    steps,
    get last() {
      for (let index = run.steps.length - 1; index >= 0; index--) {
        const title = stepTitle(run.steps[index], workspace);
        if (title) return title;
      }
      return info?.summary;
    },
    get took() {
      const ms = info?.endedAt !== undefined ? info.endedAt - info.startedAt : status === "running" && info ? now() - info.startedAt : info?.usage?.durationMs;
      return ms === undefined ? undefined : elapsed(Math.max(0, Math.floor(ms / 1000)));
    },
  };
}
export const stepsSaid = (n: number) => `${n} step${n === 1 ? "" : "s"}`;
export const runLive = (scope: { host: Host; session: string }, run: SubagentRun) => {
  const chat = scope.host.chat(scope.session);
  if (busy(chat.status) && chat.messages.at(-1)?.id === run.message.id) return true;
  // A background run goes on after its turn: the host says whether it still drives it.
  return run.info?.background === true && run.info.status === "running" && scope.host.sessions().some((session) => session.id === scope.session && session.background === true);
};
