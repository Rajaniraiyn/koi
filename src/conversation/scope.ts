// Session whose panels tool-call actions open; without one (a lone preview) rows have no actions.
import { context } from "nsh";
import type { Host } from "../host";

export const ToolScope = context<{ host: Host; session: string } | undefined>(undefined);

export const workspaceIn = (scope: ReturnType<typeof ToolScope>) => scope?.host.sessions().find((session) => session.id === scope.session)?.workspace;
