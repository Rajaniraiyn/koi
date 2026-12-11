// Reading a previewed run whole (`host/steps.ts`), for every view that needs it: the conversation when an agent row opens
// (`transcript.ts` `fill`), and a panel the dock restored (`panels/subagent.tsx`). One reader per host, so a run asked
// for by two views at once is read once: a read in flight is shared. The steps are handed over, never kept here (a reply
// holds them once the view swaps them in); what stays is the mark of a read that failed.
import type { Host } from "../host";
import type { AgentPart } from "../host/messages";

type Entry = {
  /** The read under way. */
  reading?: Promise<AgentPart[]>;
  /** The last read failed: a view that asks by itself does not read again. */
  failed?: boolean;
};

const entries = new WeakMap<Host, Map<string, Entry>>();

/**
 * The whole steps of `run` in the reply `message` at `ordinal` of `session`, none where they cannot be read. `again`: the
 * user asks (an agent row opens), so a read that failed is made again; a view that asks by itself (a restored panel) takes
 * the failure, and does not read the run a second time for one open. A run that was read is not remembered: a view that
 * asks again (a panel restored later) reads it again, as its reply holds none of it unless a view put it there.
 */
export function readRun(host: Host, session: string, message: string, ordinal: number, run: string, again: boolean): Promise<AgentPart[]> {
  const read = host.steps?.bind(host);
  if (!read) return Promise.resolve([]);
  const places = entries.get(host) ?? new Map<string, Entry>();
  entries.set(host, places);
  const id = `${session}\n${message}\n${run}`;
  const entry = places.get(id) ?? {};
  places.set(id, entry);
  if (entry.reading) return entry.reading;
  if (entry.failed && !again) return Promise.resolve([]);
  entry.reading = read(session, message, ordinal, run).then(
    (steps) => (places.delete(id), steps),
    () => ((entry.failed = true), []),
  ).finally(() => {
    entry.reading = undefined;
  });
  return entry.reading;
}
