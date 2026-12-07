// Koi's request/response data as clients read it (`query`), keyed by the host and the arguments. Sessions, chats and
// workspaces are not here: the sync layer pushes them live.
import { defineQueries, query } from "../lib/query";
import type { Agent, Host } from ".";
import { healthSchema, modelsSchema } from "./catalog";

export const queries = defineQueries({
  /** The models `agent` offers on the host: the last answer this device kept shows until this launch's comes. */
  models: query(({ refetching }, host: Host, agent: Agent) => host.models(agent, true, refetching), { stale: Infinity, keep: modelsSchema }),
  /** Availability of just the selected harness. */
  harnessHealth: query(async ({ refetching }, host: Host, agent: Agent) => (await host.health(refetching, true, agent))[agent], { stale: Infinity, keep: healthSchema.optional() }),
  /** What new sessions start with on the host (Settings); `setDefaults` invalidates it and `workspaceDefaults`. */
  harnessOptions: query((_, host: Host, agent: Agent) => host.harnessOptions(agent)),
  defaults: query((_, host: Host) => host.defaults()),
  /** What a new session in `workspace` starts with. */
  workspaceDefaults: query((_, host: Host, workspace: string) => host.workspaceDefaults(workspace)),
  /** A file's content, read again for each new reader. */
  file: query((_, host: Host, path: string) => host.readFile(path)),
  /** `workspace`'s uncommitted changes. */
  changes: query((_, host: Host, workspace: string) => host.changes(workspace)),
});
