// A subagent run's reply when no view holds it: a panel opened by call id (from a link, or after a relaunch) while the
// conversation's window has let go of that reply's page. The chat is searched first, then the store's pages from the chat's
// start backward, at most `pages` of them.
import type { Host } from "../host";
import { type AgentMessage, subagentRun } from "../host/messages";

/** The reply that holds the run `toolCallId` started, as a turn's messages for `ToolScope`'s `rowMessages`; none when not found. */
export async function locateRun(host: Host, session: string, toolCallId: string, pages = 20): Promise<AgentMessage[] | undefined> {
  const live = subagentRun(host.chat(session).messages, toolCallId);
  if (live) return [live.message];
  let before = host.historyBefore?.(session);
  for (let read = 0; read < pages && before !== undefined && host.history; read++) {
    const page = await host.history(session, before);
    const found = subagentRun(page.messages, toolCallId);
    if (found) return [found.message];
    before = page.before;
  }
}
