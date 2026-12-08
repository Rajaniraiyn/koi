// Wording for autonomous/wake turns: one place so divider, rail label, and any
// other surface say the same thing. Keyed to cause and run state; names runs by
// title and falls back to a generic noun only when no name exists.
import type { AgentStatus } from "./agents";
import type { Wake } from "../host/messages";

export type WakeRunLike = { name: string; status: AgentStatus; machine?: string };
export type WakeInfo = { cause: Wake["cause"]; runs: readonly WakeRunLike[] };

const nameMax = 96;
const generic = "Background agent";
const genericMany = "background agents";

export function clipName(name: string | undefined) {
  const text = name?.trim();
  if (!text) return undefined;
  if (text.length <= nameMax) return text;
  return `${text.slice(0, nameMax - 1).trimEnd()}…`;
}

export function runNameText(name: string | undefined, n = 1) {
  return clipName(name) ?? (n === 1 ? generic : genericMany);
}

export function wakeRunVerb(status: AgentStatus) {
  switch (status) {
    case "done": return "finished";
    case "failed": return "failed";
    case "stopped": return "stopped";
    case "unreachable": return "lost connection";
    case "blocked": return "needs input";
    case "waiting": return "is reconnecting";
    case "queued": return "is queued";
    case "running": return "is still running";
  }
}

function gerund(status: AgentStatus) {
  switch (status) {
    case "done": return "finishing";
    case "failed": return "failing";
    case "stopped": return "stopping";
    case "unreachable": return "losing connection";
    case "blocked": return "needing input";
    case "waiting": return "reconnecting";
    case "queued": return "queueing";
    case "running": return "still running";
  }
}

function where(run: WakeRunLike) {
  const machine = run.machine?.trim();
  return machine ? ` on ${clipName(machine) ?? machine}` : "";
}

function named(run: WakeRunLike, clip = true) {
  const name = clip ? runNameText(run.name) : (run.name?.trim() || (generic));
  const machine = run.machine?.trim();
  const place = machine ? ` on ${clip ? (clipName(machine) ?? machine) : machine}` : "";
  return `${name}${place}`;
}

function joinNames(runs: readonly WakeRunLike[], clip = true) {
  const names = runs.map((run) => named(run, clip));
  if (names.length === 0) return generic;
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  const rest = names.length - 2;
  return `${names[0]}, ${names[1]} and ${rest} more`;
}

function sameStatus(runs: readonly WakeRunLike[]) {
  return runs.every((run) => run.status === runs[0]?.status) ? runs[0]?.status : undefined;
}

function outcome(runs: readonly WakeRunLike[]) {
  if (runs.length === 0) return "";
  const status = sameStatus(runs);
  if (status) return wakeRunVerb(status);
  return "ended";
}

function outcomeGerund(runs: readonly WakeRunLike[]) {
  if (runs.length === 0) return "";
  const status = sameStatus(runs);
  if (status) return gerund(status);
  return "ending";
}

function subject(runs: readonly WakeRunLike[], clip = true) {
  if (runs.length === 0) return generic;
  if (runs.length === 1) return named(runs[0], clip);
  return joinNames(runs, clip);
}

const compacted = "Conversation compacted";
// Agent cause: autonomous turn with unknown cause. No runs/titles to name.
const autonomous = "Agent acted on its own";

/** Visible divider/rail title for a wake. */
export function wakeTitle(wake: WakeInfo) {
  if (wake.cause === "compaction") return compacted;
  if (wake.cause === "agent" || wake.runs.length === 0) return autonomous;
  // Cause is 'subagent': parent started this turn because of these runs.
  return `${subject(wake.runs)} ${outcome(wake.runs)}`;
}

/** Spoken/accessibility label for a wake. */
export function wakeSpoken(wake: WakeInfo) {
  if (wake.cause === "compaction") return compacted;
  if (wake.cause === "agent" || wake.runs.length === 0) return autonomous;
  // subagent cause means parent continued because of these runs.
  if (wake.runs.length === 1) return `${named(wake.runs[0], false)} ${gerund(wake.runs[0].status)}`;
  return `${subject(wake.runs, false)} ${outcomeGerund(wake.runs)}`;
}

/** Turn-rail label: same as divider title (names live runs). */
export function wakeRailLabel(wake: WakeInfo) {
  return wakeTitle(wake);
}

/** Heading used above the expanded list. */
export function wakeHeading(runs: readonly WakeRunLike[]) {
  if (runs.length === 0) return "Background agents";
  if (runs.length === 1) return named(runs[0]);
  const status = sameStatus(runs);
  if (status) return `${runs.length} background agents ${wakeRunVerb(status)}`;
  return `${runs.length} background agents ended`;
}
