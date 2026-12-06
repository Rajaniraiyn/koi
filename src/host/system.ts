// The machine a host's agents run on, as one seam: its home folder, an AI SDK sandbox (files and processes: what the
// agents' CLIs, git and the host's file views go through), its shells, its workspaces' file index and folder making.
// `localSystem` is this machine's (nsh's own runtime, koi-pty, koi-find); `sshSystem` (src/ssh) is another's, over an
// SSH connection. Everything a host knows of its machine goes through here, written once over whichever it is given.
import type { Experimental_SandboxSession as SandboxSession } from "@ai-sdk/provider-utils";
import { mkdir } from "fs/promises";
import { homedir } from "os";
import { createNshSandbox } from "../harness/sandbox";
import { createFinder, type FileEntry, type FileMatch } from "../native/find";
import { type Pty, spawnShell } from "../native/pty";

export type System = {
  /** The machine's home folder: where the agents start, and the scratch folder's parent. */
  home: string;
  /** Files and processes on the machine; one for its whole life (Codex's app-server, started once, serves every workspace). */
  sandbox: SandboxSession;
  /** Starts the user's login shell in `cwd`, `cols` × `rows` cells. */
  spawnShell(cwd: string, cols: number, rows: number): Promise<Pty>;
  /** The `limit` files of `workspace` that best match `query`, best first (an empty query: the most recently changed). */
  findFiles(workspace: string, query: string, limit?: number): Promise<FileMatch[]>;
  /** What is in the folder `dir` of `workspace` (`""`: the workspace) as git sees it, ignored files left out: folders first, then files, by name. */
  listFiles(workspace: string, dir: string): Promise<FileEntry[]>;
  /** `workspace`'s files may have changed (a turn in it ended): a system that does not watch them reads them again. */
  filesChanged(workspace: string): void;
  /** Lets `workspace`'s file index go (the workspace was removed). */
  closeFiles(workspace: string): void;
  /** Makes the folder `path`, and its parents. */
  makeFolder(path: string): Promise<void>;
};

/** This machine: nsh's sandbox, koi-pty's shells and koi-find's watched indexes. */
export function localSystem(): System {
  const home = homedir();
  const finder = createFinder();
  return {
    home,
    sandbox: createNshSandbox({ workDir: home }),
    spawnShell,
    findFiles: finder.find,
    listFiles: finder.list,
    // koi-find watches the workspace: its index is current already.
    filesChanged() {},
    closeFiles: finder.close,
    makeFolder: async (path) => void (await mkdir(path, { recursive: true })),
  };
}
