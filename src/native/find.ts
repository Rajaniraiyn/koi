// The workspace's files as `@` suggests them and the files panel lists them
// (`koi-find`: fff's index of the folder, as git sees it, kept current as
// files change). The host searches for itself and for the machines it serves;
// only desktops have workspaces (`canFind`). A workspace somewhere else is an
// index of the files it lists (`fileIndex`).
import { type Entry, type FileMatch as Match, Finder } from "koi-find";

/** A file that matches: its `path` from the workspace, how well it matches (higher is better) and where (UTF-16 offsets into `path`). */
export type FileMatch = Omit<Match, "indices"> & { indices?: number[] };

/** A file or folder in a workspace's folder: its name, and its change as git sees it (`M`, `A`, `U`, `D`, `R`; a folder's its files' one kind of change, or `M`). */
export type FileEntry = Omit<Entry, "status"> & { status?: string };

/** Whether this machine searches workspaces: macOS, Windows and Linux. */
export const canFind: boolean = Finder.available();

/** `entries` as `FileEntry`s: a status only where there is one. */
const entries = (all: Entry[]): FileEntry[] => all.map(({ name, folder, status }) => (status ? { name, folder, status } : { name, folder }));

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
      return entries(await finder(workspace).list(dir));
    },
    /** Lets `workspace`'s index go: its watcher stops once nothing else in the app has it open. */
    close(workspace: string) {
      open.get(workspace)?.dispose();
      open.delete(workspace);
    },
  };
}

/** A file an index is given: its path from the workspace (`/` between folders), and its change as git sees it (as `FileEntry.status`). */
export type IndexedFile = { path: string; status?: string };

/**
 * An index of files it is given rather than walks (another machine's workspace, as `git ls-files` and `git status` list
 * it there): searched as `createFinder`'s are (fff's matcher, typos forgiven; a change breaks a tie) and listed as its
 * are (folders first, a folder's status its files' one kind of change, else `M`); `set` replaces its files. It reads
 * nothing from this machine, so it needs no grant and works on every platform the app runs on.
 */
export function fileIndex(files: IndexedFile[] = []) {
  const index = Finder.over(files);
  return {
    set(next: IndexedFile[]) {
      index.update(next);
    },
    /** The `limit` files that best match `query`, best first (an empty query: the changed ones first). Hidden files only when the query has a `.` for them. */
    async find(query: string, limit = 50): Promise<FileMatch[]> {
      return index.find(query, limit);
    },
    async list(dir: string): Promise<FileEntry[]> {
      return entries(await index.list(dir));
    },
    close() {
      index.update([]);
    },
  };
}
export type FileIndex = ReturnType<typeof fileIndex>;
