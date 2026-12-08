// The machine a host's agents run on, as one seam: `localSystem` is this machine's, `sshSystem` (src/ssh) another's.
import type { SandboxSession } from "../harness/sandbox";
import { mkdir } from "fs/promises";
import { homedir } from "os";
import { platform } from "nsh";
import { createNshSandbox, joinCommand } from "../harness/sandbox";
import { createFinder, type FileEntry, type FileMatch } from "../native/find";
import { type Pty, spawnShell } from "../native/pty";

export type System = {
  /** The machine's operating system, as nsh names it, where it is known (a machine reached over SSH does not say). */
  os?: string;
  /** The machine's home folder: where the agents start, and the scratch folder's parent. */
  home: string;
  /** Files and processes; one for the system's whole life (Codex's app-server serves every workspace). */
  sandbox: SandboxSession;
  /** Starts the user's login shell in `cwd`, `cols` × `rows` cells. */
  spawnShell(cwd: string, cols: number, rows: number): Promise<Pty>;
  /** The `limit` files of `workspace` that best match `query`, best first (an empty query: the most recently changed). */
  findFiles(workspace: string, query: string, limit?: number): Promise<FileMatch[]>;
  /** The folder `dir` of `workspace` (`""`: the workspace) as git sees it, ignored files left out: folders first, then files, by name. */
  listFiles(workspace: string, dir: string): Promise<FileEntry[]>;
  /** `workspace`'s files may have changed; a system that does not watch them reads them again. */
  filesChanged(workspace: string): void;
  /** Lets `workspace`'s file index go. */
  closeFiles(workspace: string): void;
  /** Makes the folder `path`, and its parents. */
  makeFolder(path: string, mode?: number): Promise<void>;
};

export function localSystem(): System {
  const home = homedir();
  const finder = createFinder();
  const sandbox = createNshSandbox({ workDir: home });
  return {
    os: platform.os,
    home,
    sandbox,
    spawnShell,
    findFiles: finder.find,
    listFiles: finder.list,
    // koi-find watches the workspace.
    filesChanged() {},
    closeFiles: finder.close,
    async makeFolder(path, mode) {
      if (mode === undefined || platform.os === "windows") return mkdir(path, { recursive: true });
      const { exitCode, stderr } = await sandbox.run({
        command: joinCommand(["sh", "-c", 'mkdir -p -m "$2" "$1"', "mkdir", path, mode.toString(8)]),
      });
      if (exitCode !== 0) throw new Error(stderr.trim() || `Cannot make ${path}`);
    },
  };
}
