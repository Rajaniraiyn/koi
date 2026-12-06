// Session whose panels tool-call actions open; without one (a lone preview) rows have no actions.
import { context } from "nsh";
import type { Host } from "../host";

export const ToolScope = context<{ host: Host; session: string } | undefined>(undefined);

export const workspaceIn = (scope: ReturnType<typeof ToolScope>) => scope?.host.sessions().find((session) => session.id === scope.session)?.workspace;

/** `path` on the session's machine: as given when absolute, else in `workspace`. */
export const resolvePath = (path: string, workspace: string | undefined) =>
  !workspace || path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path) ? path : `${workspace.replace(/\/$/, "")}/${path}`;

/** `path` as a row says it: relative to `workspace` when inside it. */
export const shortPath = (path: string, workspace: string | undefined) => {
  const root = workspace?.replace(/\/$/, "");
  return root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
};
