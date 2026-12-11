// Who sent a prompt, when an agent did rather than the user (`Origin`, a delegated task's prompt or a follow-up): a compact
// line above its bubble, the sender harness's mark and its session's title, a button that opens that session through the
// same path a `koi://session` link takes (`followLink`, `app/links.ts`). The title is read live from the sender's machine, so
// a rename shows; a session that was removed, or a machine that is away or not paired here, says so in words and stays
// pressable (the app answers the press with its own notice). The user's own prompt has none.
// Axes: space needs nothing (the title clamps to one line, `max-w-64`); input decides the button's size (`Button`'s chip, its
// hit slop on touch); state decides the words (found, removed, machine away).
import { computed } from "nsh";
import type { Origin } from "../host/messages";
import { followLink } from "../app/links";
import { sessionLink } from "../lib/session-link";
import { harnessIcon } from "../ui/harness-icon";
import { Button } from "../ui/button";
import * as icon from "../ui/icon";
import { machineOf } from "./remotes";
import { ToolScope, workspaceIn } from "./scope";

/** The sender as its machine lists it now. */
function useSender(origin: () => Origin) {
  const scope = ToolScope();
  return computed(() => {
    const { host, reach } = machineOf(scope?.host, origin().host);
    const listed = host?.sessions() ?? [];
    const info = listed.find((each) => each.id === origin().session);
    if (info) return info.title || "Session";
    if (host && reach === "connected" && listed.length) return "Removed session";
    return "Another agent";
  });
}

export function Sender(props: { origin: Origin }) {
  const scope = ToolScope();
  const title = useSender(() => props.origin);
  const open = () => {
    if (scope) void followLink(scope.host, workspaceIn(scope) ?? "", sessionLink({ host: props.origin.host, session: props.origin.session }));
  };
  return (
    <Button
      label={title()}
      accessibilityLabel={`From ${title()}, open it`}
      icon={props.origin.agent ? harnessIcon(props.origin.agent) : icon.agent}
      variant="ghost"
      size="chip"
      class="max-w-64 self-end"
      onPress={open}
    />
  );
}
