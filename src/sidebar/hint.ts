import type { SessionInfo } from "../host";
import { fullTime } from "../ui/time";
import { type SessionState, stateLabels } from "./model";

/**
 * What a session row's tooltip says, drawn while the row is hovered or focused: the title (a line may cut it), the state
 * if it has one, the last words of the conversation, and when it last moved. The last words are the digest the store
 * wrote with the last save (`SessionInfo.digest`), so no transcript is read and a row costs nothing until it is asked
 * about. It is a tooltip, not a second line: the sidebar's rows are one line of a title and an age, which the list is
 * scanned by (a second line would double its rows' height and hide the other sessions), and the last words help to
 * choose between two titles, which is what a pointer's rest asks for. A finger has no hover and the guides give it no
 * tooltips, so a phone's row shows no digest; its title and age are the row.
 */
export function hintOf(session: SessionInfo | undefined, state: SessionState) {
  if (!session) return undefined;
  const said = session.digest?.lastReply || session.digest?.lastPrompt;
  const lines = [stateLabels[state], said, fullTime(session.updated)].filter((line) => line);
  return { label: session.title, detail: lines.join("\n") };
}
