// Session whose panels tool-call actions open; without one (a lone preview) rows have no actions.
import { context, effect } from "nsh";
import type { Host } from "../host";
import type { AgentMessage } from "../host/messages";
import { sessionOf } from "../host/session-table";

/** `answersBelow`: the session's pending approvals and questions are answered in the dock over its composer (`composer/pending.tsx`),
 * so a row of this transcript keeps them as a read-only record that points there (`AnswerBelow`). A surface that is not the
 * conversation (a subagent's panel, an agent on another machine) has no dock, so its rows answer in place. */
/** `openRun`: a view of the run is opening, so a page that held only a preview of its steps reads them whole (`transcript.ts`). */
export const ToolScope = context<{ host: Host; session: string; rowMessages?: () => AgentMessage[]; answersBelow?: true; workspace?: () => string | undefined; openRun?: (run: string) => Promise<void> } | undefined>(undefined);

/**
 * The session's workspace. A scope whose owner keeps it as a value (`workspace`, one computed for every row it holds)
 * says it; else it is looked up by id.
 */
export const workspaceIn = (scope: ReturnType<typeof ToolScope>) => (scope?.workspace ? scope.workspace() : scope && sessionOf(scope.host, scope.session)?.workspace);

/**
 * Keep the live transcript while a view uses it, including independently mounted panels. `shown`: a view kept mounted
 * behind another (frozen, `lib/freeze.ts`) holds none while it is hidden, and takes it up again as it is shown.
 */
export function useChatLease(host: () => Host, session: () => string | undefined, shown: () => boolean = () => true) {
  effect(() => {
    const owner = host();
    const id = session();
    if (id && shown()) return owner.retainChat?.(id);
  });
}

/**
 * The steps of the subagent or background run `run` of `session`, streamed to a mirror while this view of the run is
 * mounted and shown (a docked panel, an expanded agent row): the lease of the view, not of the session. A host with all
 * of its own data keeps the chat as `useChatLease` does.
 */
export function useRunLease(host: () => Host, session: () => string | undefined, run: () => string | undefined, shown: () => boolean = () => true) {
  effect(() => {
    const owner = host();
    const id = session();
    const at = run();
    if (!id || !at || !shown()) return;
    return owner.retainRun ? owner.retainRun(id, at) : owner.retainChat?.(id);
  });
}

/** The live output of the tool call `tool` of `session`, streamed to a mirror while its row is open (`open`). Previews come with the page. */
export function useOutputLease(host: () => Host, session: () => string | undefined, tool: () => string | undefined, open: () => boolean = () => true) {
  effect(() => {
    const owner = host();
    const id = session();
    const call = tool();
    if (id && call && open()) return owner.retainOutput?.(id, call);
  });
}
