// What wakes the agent: the background runs that ended while it was idle, as the `data-wake` marker that leads its
// autonomous reply, and (for a runtime that does not wake itself) the prompt the host sends to start that reply.
import type { EndedRun } from "./chunks";
import type { Wake } from "./messages";

/** The marker of a reply that `ended` woke; none ended (a turn the agent started for a reason the host cannot tell): cause `agent`. */
export const wakeFor = (ended: Iterable<EndedRun>, at = Date.now()): Wake => {
  const runs = [...ended].map(({ toolCallId, name, status }) => ({ toolCallId, name, status }));
  return { cause: runs.length ? "subagent" : "agent", runs, at };
};

/** `wake` with `ended` added: a run counted once, however often it is told. */
export const wakeWith = (wake: Wake, ended: EndedRun): Wake =>
  wake.runs.some(({ toolCallId }) => toolCallId === ended.toolCallId)
    ? wake
    : { ...wake, cause: "subagent", runs: [...wake.runs, { toolCallId: ended.toolCallId, name: ended.name, status: ended.status }] };

/** How much of a run's report the wake prompt carries; the rest is in the run's own panel. */
const reportLimit = 1500;

/** The prompt that wakes the agent to the runs that `ended`: who finished, how, and what each reported. */
export function wakePrompt(ended: readonly EndedRun[]): string {
  const lines = ended.map(({ name, status, report }) => {
    const said = report?.trim();
    const clipped = said && said.length > reportLimit ? `${said.slice(0, reportLimit)}…` : said;
    return `- ${name} (${status})${clipped ? `: ${clipped}` : ""}`;
  });
  return [`Background ${ended.length === 1 ? "agent" : "agents"} finished while you were idle:`, ...lines, "Continue with their results."].join("\n");
}
