// What the isolated checkout asks of Git, as small questions over one process runner. Every call names the directory it
// runs in; none runs in the delegating session's own working tree except reads (`rev-parse`, `ls-tree`, `grep`) and
// the refs and `.git/worktrees` bookkeeping that `git worktree add` shares by design.
import { joinCommand } from "../../harness/sandbox";
import type { System } from "../system";

export type Output = { exitCode: number; stdout: string; stderr: string };
/** Runs `argv` in `cwd` on the machine; a program that cannot start answers 127. */
export type Run = (argv: string[], cwd: string) => Promise<Output>;

/** The machine's own processes, through its sandbox (local or over SSH). */
export const runOn = ({ sandbox }: Pick<System, "sandbox">): Run => async (argv, cwd) => {
  try {
    return await sandbox.run({ command: joinCommand(argv), workingDirectory: cwd });
  } catch (error) {
    return { exitCode: 127, stdout: "", stderr: error instanceof Error ? error.message : String(error) };
  }
};

const fields = (text: string) => text.split("\0").filter(Boolean);
const failed = (what: string, { stderr, stdout }: Output) => new Error(`${what}: ${(stderr || stdout).trim() || "git failed"}`);

/** What a repository offers a checkout made from its HEAD. */
export type Repository = {
  /** The working tree's root. */
  top: string;
  /** The commit a child starts from. */
  head: string;
  /** Bytes of the tracked files at HEAD (what a plain checkout writes). */
  bytes: number;
  /** Tracked entries at the top of HEAD's tree, which a clone copies. */
  entries: string[];
  submodules: boolean;
  lfs: boolean;
};

/** Why `workspace` is no place to make a checkout from, as a sentence; none when it is. */
export type Inspection = { repository: Repository } | { refusal: string; next: string };

export async function inspect(run: Run, workspace: string): Promise<Inspection> {
  const root = await run(["git", "rev-parse", "--show-toplevel"], workspace);
  if (root.exitCode !== 0) {
    return { refusal: `${workspace} is not inside a Git repository, so a child has no commit to start from`, next: 'call again with `isolation: "shared"`, or ask the user to run `git init` and commit there first' };
  }
  const top = root.stdout.trim();
  const head = await run(["git", "rev-parse", "--verify", "HEAD^{commit}"], top);
  if (head.exitCode !== 0) return { refusal: `${top} has no commit yet`, next: 'commit once there, or call again with `isolation: "shared"`' };
  const [tree, entries, attributes] = await Promise.all([
    run(["git", "ls-tree", "-r", "-l", "-z", "HEAD"], top),
    run(["git", "-c", "core.quotePath=false", "ls-tree", "-z", "--name-only", "HEAD"], top),
    // Exit 1 means no file says `filter=lfs`.
    run(["git", "grep", "-l", "-F", "filter=lfs", "HEAD", "--", ":(glob)**/.gitattributes", ".gitattributes"], top),
  ]);
  if (tree.exitCode !== 0) throw failed("Could not read HEAD's tree", tree);
  let bytes = 0;
  let submodules = false;
  for (const record of fields(tree.stdout)) {
    const [meta] = record.split("\t", 1);
    const [mode, , , size] = meta.trim().split(/\s+/);
    if (mode === "160000") submodules = true;
    else bytes += Number(size) || 0;
  }
  return { repository: { top, head: head.stdout.trim(), bytes, entries: fields(entries.stdout), submodules, lfs: attributes.exitCode === 0 } };
}

const exists = async (run: Run, top: string, ref: string) => (await run(["git", "rev-parse", "--verify", "--quiet", ref], top)).exitCode === 0;

/** `wanted`, or `wanted-2`, `wanted-3`… the first branch name no ref uses. */
export async function freeBranch(run: Run, top: string, wanted: string): Promise<string> {
  for (let n = 1; ; n++) {
    const name = n === 1 ? wanted : `${wanted}-${n}`;
    if (!(await exists(run, top, `refs/heads/${name}`))) return name;
  }
}

export const hasBranch = (run: Run, top: string, branch: string) => exists(run, top, `refs/heads/${branch}`);

/** A worktree on a new `branch` at `commit`; `files: false` leaves it empty (no checkout) for a clone to fill. */
export async function addWorktree(run: Run, top: string, path: string, branch: string, commit: string, files: boolean) {
  const done = await run(["git", "worktree", "add", "-q", ...(files ? [] : ["--no-checkout"]), "-b", branch, path, commit], top);
  if (done.exitCode !== 0) throw failed("git worktree add failed", done);
}

/**
 * Makes the clone in `path` (cloned from some state of the repository) equal `commit`'s tree. Only the new worktree is
 * written: the index is rebuilt from HEAD, files git finds changed are restored, everything untracked or ignored is
 * removed. Files that already match are left alone, so they keep sharing blocks with their source.
 */
// TODO(cow-optimize): the re-hash happens in `update-index --refresh` (the clones have new inodes); see `createWorktrees`.
export async function settle(run: Run, path: string, commit: string, list: string, write: (text: string) => Promise<void>) {
  // The one directory that may be cleaned is the worktree just made: never another.
  const root = await run(["git", "rev-parse", "--show-toplevel"], path);
  if (root.exitCode !== 0 || !sameFolder(root.stdout.trim(), path)) throw new Error(`${path} is not the worktree that was made`);
  const reset = await run(["git", "reset", "-q"], path);
  if (reset.exitCode !== 0) throw failed("git reset failed", reset);
  // Exits 1 when a file differs; what differs is listed next.
  await run(["git", "update-index", "-q", "--refresh"], path);
  const changed = await run(["git", "diff-files", "--name-only", "-z"], path);
  if (changed.exitCode !== 0) throw failed("git diff-files failed", changed);
  if (changed.stdout.length) {
    await write(changed.stdout);
    const restored = await run(["git", "checkout", "-q", `--pathspec-from-file=${list}`, "--pathspec-file-nul", "--"], path);
    if (restored.exitCode !== 0) throw failed("git checkout failed", restored);
  }
  const cleaned = await run(["git", "clean", "-q", "-ffdx"], path);
  if (cleaned.exitCode !== 0) throw failed("git clean failed", cleaned);
  const [head, status] = await Promise.all([run(["git", "rev-parse", "HEAD"], path), run(["git", "status", "--porcelain", "-z"], path)]);
  if (head.stdout.trim() !== commit || status.stdout.length) throw new Error(`the clone does not match ${commit.slice(0, 12)}`);
}

const sameFolder = (a: string, b: string) => a.replace(/[\\/]+$/, "") === b.replace(/[\\/]+$/, "");

/** What a checkout holds that its removal would lose. */
export type Unsaved = { uncommitted: boolean; commits: number };

/** The checkout's uncommitted changes, and the commits of its branch that no other branch or remote ref holds. */
export async function unsaved(run: Run, path: string, branch: string): Promise<Unsaved> {
  const [status, count] = await Promise.all([
    run(["git", "status", "--porcelain", "-z", "--untracked-files=all"], path),
    run(["git", "rev-list", "--count", `refs/heads/${branch}`, "--not", `--exclude=${branch}`, "--branches", "--remotes"], path),
  ]);
  if (status.exitCode !== 0) throw failed("git status failed", status);
  if (count.exitCode !== 0) throw failed("git rev-list failed", count);
  return { uncommitted: status.stdout.length > 0, commits: Number(count.stdout.trim()) || 0 };
}

export async function removeWorktree(run: Run, top: string, path: string, branch: string, deleteBranch: boolean) {
  const removed = await run(["git", "worktree", "remove", "--force", path], top);
  if (removed.exitCode !== 0) throw failed("git worktree remove failed", removed);
  await run(["git", "worktree", "prune"], top);
  if (deleteBranch) await run(["git", "branch", "-D", branch], top);
}
