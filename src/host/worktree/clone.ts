// Fills a worktree by cloning the tracked files of the repository's own checkout instead of writing them from Git's
// objects: the clone shares blocks with its source until either changes, so a large tree costs metadata, not bytes.
import type { System } from "../system";
import type { Cloner } from "./detect";
import { type Repository, type Run, settle } from "./git";

/** The most sources one `cp` is given, to stay under any command line limit. */
const batch = 200;

/**
 * Clones `repository`'s tracked top-level entries into the empty worktree `path`, then lets Git make the clone equal
 * HEAD: edits in the source are undone in the clone (never in the source), and untracked and ignored files, such as
 * a `.env` or `node_modules`, are not carried. Throws when any step fails; the caller removes the half-made worktree.
 */
export async function cloneInto({ sandbox }: Pick<System, "sandbox">, run: Run, cloner: Cloner, repository: Repository, path: string, list: string) {
  const present: string[] = [];
  for (const name of repository.entries) {
    // A top-level entry the source lost is restored by Git below.
    if (await sandbox.stat({ path: `${repository.top}/${name}` })) present.push(`${repository.top}/${name}`);
  }
  for (let i = 0; i < present.length; i += batch) {
    const done = await run([...cloner.slice(0, -1), "--", ...present.slice(i, i + batch), `${path}/`], repository.top);
    if (done.exitCode !== 0) throw new Error(`cloning files failed: ${(done.stderr || done.stdout).trim()}`);
  }
  try {
    await settle(run, path, repository.head, list, async (text) => void (await sandbox.writeTextFile({ path: list, content: text })));
  } finally {
    await Promise.resolve(sandbox.deleteFile({ path: list })).catch(() => {});
  }
}
