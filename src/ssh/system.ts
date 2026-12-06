// An SSH machine as a host's `System` (src/host/system.ts): its home, its sandbox (src/ssh/sandbox.ts), its login shell
// in a terminal over the link, and its workspaces' files indexed here. Nothing watches files there, so each
// workspace's index is the list git gives (`git ls-files`, with `git status`'s changes; a bounded `find` outside git),
// read again when a turn in it ends, when the files panel opens its root, and at a search once it is 30 s old.
import type { System } from "../host/system";
import { type FileIndex, fileIndex, type IndexedFile } from "../native/find";
import type { SshLink } from "./link";
import { fromNulLine, nulAsLines, quote } from "./remote";
import { sshSandbox } from "./sandbox";

/** How old an index may be at a search before it is read again (what a turn's end did not catch: the user's own edits). */
const staleAfter = 30_000;
/** The most files a folder outside git is indexed with (`find` walks everything: a home folder would be too much). */
const findLimit = 20_000;

/** The machine `link` reaches, as a host's system. */
export async function sshSystem(link: SshLink): Promise<System> {
  const home = await remoteHome(link);
  const sandbox = sshSandbox(link, home);
  const workspaces = new Map<string, { index: FileIndex; readAt: number; reading?: Promise<void> }>();

  /** Reads `workspace`'s files again, once at a time: a read in flight is the one asked for. */
  function refresh(workspace: string) {
    const entry = workspaces.get(workspace) ?? { index: fileIndex(), readAt: 0 };
    workspaces.set(workspace, entry);
    entry.reading ??= listWorkspace(sandbox, workspace)
      .then((files) => {
        if (workspaces.get(workspace) !== entry) return;
        entry.index.set(files);
        entry.readAt = Date.now();
      })
      .finally(() => (entry.reading = undefined));
    return entry.reading;
  }
  /** `workspace`'s index: read first if it never was, read again in the background once stale. */
  async function indexOf(workspace: string) {
    const entry = workspaces.get(workspace);
    if (!entry?.readAt) await refresh(workspace);
    else if (Date.now() - entry.readAt > staleAfter) void refresh(workspace).catch(() => {});
    return workspaces.get(workspace)?.index ?? fileIndex();
  }

  return {
    home,
    sandbox,
    spawnShell: (cwd, cols, rows) => link.tty(undefined, cwd, cols, rows),
    findFiles: async (workspace, query, limit) => (await indexOf(workspace)).find(query, limit),
    async listFiles(workspace, dir) {
      // The panel opening lists the root: what it shows is read now.
      if (!dir) await refresh(workspace);
      return (await indexOf(workspace)).list(dir);
    },
    filesChanged(workspace) {
      if (workspaces.has(workspace)) void refresh(workspace).catch(() => {});
    },
    closeFiles(workspace) {
      workspaces.get(workspace)?.index.close();
      workspaces.delete(workspace);
    },
    async makeFolder(path) {
      const { exitCode, stderr } = await sandbox.run({ command: `mkdir -p ${quote(path)}` });
      if (exitCode !== 0) throw new Error(stderr.trim() || `Cannot make ${path}`);
    },
  };
}

/** The far machine's home folder. */
async function remoteHome(link: SshLink) {
  const { exitCode, stdout } = await sshSandbox(link, "/").run({ command: `printf '%s\\n' "$HOME"` });
  const home = stdout.slice(0, -1);
  if (exitCode !== 0 || !home.startsWith("/")) throw new Error(`${link.target} has no home folder`);
  return home;
}

/** The files of `workspace` as git sees them (ignored ones left out, untracked ones in), with their changes; outside git, the first `findLimit` files `find` gives. */
async function listWorkspace(sandbox: ReturnType<typeof sshSandbox>, workspace: string): Promise<IndexedFile[]> {
  const git = (args: string) => sandbox.run({ command: `git -C ${quote(workspace)} ${args} | ${nulAsLines}` });
  const [listed, status] = await Promise.all([git("ls-files -co --exclude-standard -z"), git("status --porcelain=v1 -z --untracked-files=all")]);
  const records = (output: string) => output.split("\n").filter(Boolean).map(fromNulLine);
  // `| tr` hides git's own exit status: no listing and a complaint is a folder outside git (or no git there).
  if (!listed.stdout && listed.stderr.trim()) {
    const found = await sandbox.run({
      command: `cd ${quote(workspace)} && find . \\( -name .git -o -name node_modules \\) -prune -o -type f -print | head -n ${findLimit}`,
    });
    if (found.exitCode !== 0) throw new Error(found.stderr.trim() || `Cannot list ${workspace}`);
    return found.stdout.split("\n").filter(Boolean).map((line) => ({ path: line.replace(/^\.\//, "") }));
  }
  const changes = gitStatuses(records(status.stdout));
  return records(listed.stdout).map((path) => {
    const change = changes.get(path);
    return change ? { path, status: change } : { path };
  });
}

/**
 * `git status --porcelain=v1 -z`'s records as each path's change in koi-find's letters: `U` untracked, `A` added, `D`
 * deleted, `R` renamed, any other change `M`. A rename's record is followed by its old path, skipped.
 */
export function gitStatuses(records: string[]): Map<string, string> {
  const changes = new Map<string, string>();
  for (let i = 0; i < records.length; i++) {
    const xy = records[i].slice(0, 2);
    const path = records[i].slice(3);
    if (/[RC]/.test(xy)) i++;
    const change = xy === "??" ? "U" : xy.includes("R") ? "R" : xy[0] === "A" ? "A" : xy.includes("D") ? "D" : "M";
    changes.set(path, change);
  }
  return changes;
}
