// The workspace's files as `@` suggests them (`koi-find`: fff's index of the
// folder, as git sees it, kept current as files change). The host searches
// for itself and for the machines it serves; only desktops have workspaces
// (`canFind`).
import { Finder } from "koi-find";

/** A file that matches: its `path` from the workspace, how well it matches (higher is better) and where (UTF-16 offsets into `path`). */
export type FileMatch = { path: string; score: number; indices?: number[] };

/** Whether this machine searches workspaces: macOS, Windows and Linux. */
export const canFind: boolean = Finder.available();

/** The `limit` files of `workspace` that best match `query`, best first (an empty query: the files changed most recently). Hidden files only when the query has a `.` for them. Rejects where workspaces are not searched (`canFind`) or not granted. */
export function findFiles(workspace: string, query: string, limit = 50): Promise<FileMatch[]> {
  return Finder.find(workspace, query, limit);
}
