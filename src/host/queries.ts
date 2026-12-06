// Koi's request/response data as clients read it (`query`), keyed by the host and the arguments. Sessions, chats and
// workspaces are not here: the sync layer pushes them live.
import { defineQueries, query } from "../lib/query";
import type { Agent, Host } from ".";
import { healthsSchema, modelsSchema } from "./catalog";

export const queries = defineQueries({
  /** The models `agent` offers on the host: the last answer this device kept shows until this launch's comes. */
  models: query((_, host: Host, agent: Agent) => host.models(agent, true), { stale: Infinity, keep: modelsSchema }),
  /** Whether the host's agents are installed and signed in; `refetch()` checks again. Kept as `models`. */
  health: query(({ refetching }, host: Host) => host.health(refetching, true), { stale: Infinity, keep: healthsSchema }),
  /** What new sessions start with on the host (Settings); `setDefaults` invalidates it and `workspaceDefaults`. */
  defaults: query((_, host: Host) => host.defaults()),
  /** What a new session in `workspace` starts with. */
  workspaceDefaults: query((_, host: Host, workspace: string) => host.workspaceDefaults(workspace)),
  /** A file's content, read again for each new reader. */
  file: query((_, host: Host, path: string) => host.readFile(path)),
  /** `workspace`'s uncommitted changes. */
  changes: query((_, host: Host, workspace: string) => host.changes(workspace)),
});
