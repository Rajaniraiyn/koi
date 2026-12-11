// Session whose panels tool-call actions open; without one (a lone preview) rows have no actions.
import { context, effect } from "nsh";
import type { Host } from "../host";
import type { AgentMessage } from "../host/messages";

/** `answersBelow`: the session's pending approvals and questions are answered in the dock over its composer (`composer/pending.tsx`),
 * so a row of this transcript keeps them as a read-only record that points there (`AnswerBelow`). A surface that is not the
 * conversation (a subagent's panel, an agent on another machine) has no dock, so its rows answer in place. */
export const ToolScope = context<{ host: Host; session: string; rowMessages?: () => AgentMessage[]; answersBelow?: true } | undefined>(undefined);

export const workspaceIn = (scope: ReturnType<typeof ToolScope>) => scope?.host.sessions().find((session) => session.id === scope.session)?.workspace;

/** Keep the live transcript while a view uses it, including independently mounted panels. */
export function useChatLease(host: () => Host, session: () => string | undefined) {
  effect(() => {
    const owner = host();
    const id = session();
    if (id) return owner.retainChat?.(id);
  });
}
