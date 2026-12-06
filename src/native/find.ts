// The workspace's files as `@` suggests them and the files panel lists them
// (`koi-find`: fff's index of the folder, as git sees it, kept current as
// files change). The host searches for itself and for the machines it serves;
// only desktops have workspaces (`canFind`).
import { type Entry, type FileMatch as Match, Finder } from "koi-find";

/** A file that matches: its `path` from the workspace, how well it matches (higher is better) and where (UTF-16 offsets into `path`). */
export type FileMatch = Omit<Match, "indices"> & { indices?: number[] };

/** A file or folder in a workspace's folder: its name, and its change as git sees it (`M`, `A`, `U`, `D`, `R`; a folder's its files' one kind of change, or `M`). */
export type FileEntry = Omit<Entry, "status"> & { status?: string };

/** Whether this machine searches workspaces: macOS, Windows and Linux. */
export const canFind: boolean = Finder.available();

/**
 * The workspaces' files, searched and listed: a workspace's index (its walk, its watcher, its git statuses) opens on
 * its first search or listing and lives until `close`, a search in flight finishing first. Each rejects where
 * workspaces are not searched (`canFind`) or the workspace is not granted (`ERR_ACCESS_DENIED`).
 */
export function createFinder() {
  const open = new Map<string, Finder>();
  const finder = (workspace: string) => {
    let index = open.get(workspace);
    if (!index) open.set(workspace, (index = new Finder(workspace)));
    return index;
  };
  return {
    /** The `limit` files of `workspace` that best match `query`, best first (an empty query: the files changed most recently). Hidden files only when the query has a `.` for them. */
    async find(workspace: string, query: string, limit = 50): Promise<FileMatch[]> {
      return finder(workspace).find(query, limit);
    },
    /** What is in the folder `dir` of `workspace` (its path from there, `""` for the workspace), git's ignored files left out: folders first, then files, by name. */
    async list(workspace: string, dir: string): Promise<FileEntry[]> {
      const entries = await finder(workspace).list(dir);
      return entries.map(({ name, folder, status }) => (status ? { name, folder, status } : { name, folder }));
    },
    /** Lets `workspace`'s index go: its watcher stops once nothing else in the app has it open. */
    close(workspace: string) {
      open.get(workspace)?.dispose();
      open.delete(workspace);
    },
  };
}
