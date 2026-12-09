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
  /** Paths of the gitlinks (submodules) in HEAD's tree, as Git names them. */
  gitlinks: string[];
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
  const gitlinks: string[] = [];
  for (const record of fields(tree.stdout)) {
    const tab = record.indexOf("\t");
    const [mode, , , size] = record.slice(0, tab).trim().split(/\s+/);
    if (mode === "160000") gitlinks.push(record.slice(tab + 1));
    else bytes += Number(size) || 0;
  }
  return { repository: { top, head: head.stdout.trim(), bytes, entries: fields(entries.stdout), submodules: gitlinks.length > 0, gitlinks, lfs: attributes.exitCode === 0 } };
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
export type Unsaved = {
  /** Uncommitted changes in the checkout or in any of its submodules (modified, staged, untracked, new commits not recorded). */
  uncommitted: boolean;
  /** Commits of the checkout's branch that no other branch or remote ref holds. */
  commits: number;
  /** Commits in submodules that no remote ref (and not the commit the checkout records) holds. */
  submoduleCommits: number;
};

/** Commits of `branch` that no other branch or remote ref holds; none when the branch does not exist. */
export async function unmerged(run: Run, cwd: string, branch: string): Promise<number> {
  const count = await run(["git", "rev-list", "--count", `refs/heads/${branch}`, "--not", `--exclude=${branch}`, "--branches", "--remotes"], cwd);
  if (count.exitCode !== 0) {
    if (!(await exists(run, cwd, `refs/heads/${branch}`))) return 0;
    throw failed("git rev-list failed", count);
  }
  return Number(count.stdout.trim()) || 0;
}

/**
 * The checkout's uncommitted changes (submodules included: `--ignore-submodules=none` overrides any `ignore` setting),
 * the commits of its branch that no other branch or remote ref holds, and the commits inside submodules that only this
 * checkout has. A submodule's own branches die with the checkout, so they do not count as keeping a commit.
 */
export async function unsaved(run: Run, path: string, branch: string, base: string): Promise<Unsaved> {
  if (!/^[0-9a-f]{40,64}$/.test(base)) throw new Error(`${base} is not a commit`);
  const [status, commits, inside] = await Promise.all([
    run(["git", "status", "--porcelain=v2", "-z", "--untracked-files=all", "--ignore-submodules=none"], path),
    unmerged(run, path, branch),
    // The commit the checkout started with counts as held (it may exist only in the repository's own submodule clone); so
    // does, in a nested submodule, the commit its parent records. Anything newer needs a remote ref to be safe.
    run(["git", "submodule", "foreach", "--recursive", "--quiet", `held=$sha1; [ "$displaypath" = "$sm_path" ] && held=$(git -C "$toplevel" rev-parse -q --verify "${base}:$sm_path" || echo "$sha1"); git rev-list --count HEAD --branches --not --remotes "$held"`], path),
  ]);
  if (status.exitCode !== 0) throw failed("git status failed", status);
  if (inside.exitCode !== 0) throw failed("git submodule foreach failed", inside);
  const submoduleCommits = inside.stdout.split("\n").reduce((sum, line) => sum + (Number(line.trim()) || 0), 0);
  return { uncommitted: status.stdout.length > 0, commits, submoduleCommits };
}

/** The start of a `git` command that never prompts for credentials (Windows has no `sh` to say so, and relies on `credential.interactive`): a submodule URL that needs a login fails instead of waiting for a person. */
const quiet = (os: string | undefined): string[] => (os === "windows" ? ["git"] : ["sh", "-c", 'GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=true SSH_ASKPASS=true exec git "$@"', "git"]);

/** Where `path` keeps its Git data (`--absolute-git-dir`), none when it is no repository of its own. */
async function gitDirOf(run: Run, path: string): Promise<string | undefined> {
  const top = await run(["git", "rev-parse", "--show-toplevel"], path);
  if (top.exitCode !== 0 || !sameFolder(top.stdout.trim(), path)) return undefined;
  const dir = await run(["git", "rev-parse", "--absolute-git-dir"], path);
  return dir.exitCode === 0 ? dir.stdout.trim() : undefined;
}

/**
 * Initialises the submodules of the fresh checkout `path`, recursively, from the same folder of `source` (the
 * repository's own checkout) where that has them cloned: `--reference` borrows its objects, so nothing is fetched for
 * commits it already has and little disk is used. Never throws and never prompts; what could not be done is returned as
 * a sentence naming each submodule and why, none when all were initialised.
 */
export async function initSubmodules(run: Run, os: string | undefined, path: string, source: string | undefined, has: (folder: string) => Promise<boolean>): Promise<string | undefined> {
  const problems: string[] = [];
  const visit = async (folder: string, from: string | undefined, prefix: string, depth: number): Promise<void> => {
    if (depth > 8) return void problems.push(`${prefix}: nested more than 8 levels deep`);
    const listed = await run(["git", "ls-files", "--stage", "-z"], folder);
    if (listed.exitCode !== 0) {
      problems.push(`${prefix || "."}: ${(listed.stderr || "git ls-files failed").trim()}`);
      return;
    }
    for (const record of fields(listed.stdout)) {
      const tab = record.indexOf("\t");
      if (!record.startsWith("160000 ")) continue;
      const sub = record.slice(tab + 1);
      const name = `${prefix}${sub}`;
      const there = from ? `${from}/${sub}` : undefined;
      const reference = there && (await has(`${there}/.git`)) ? await gitDirOf(run, there) : undefined;
      const done = await run([...quiet(os), "-c", "credential.interactive=never", "submodule", "update", "--init", ...(reference ? ["--reference", reference] : []), "--", sub], folder);
      if (done.exitCode !== 0) {
        const why = (done.stderr || done.stdout).trim().split("\n").filter((line) => !line.startsWith("Cloning into")).slice(-2).join(" ").trim();
        problems.push(`${name}: ${why || "git submodule update failed"}`);
        continue;
      }
      await visit(`${folder}/${sub}`, there, `${name}/`, depth + 1);
    }
  };
  await visit(path, source, "", 0);
  return problems.length ? `submodules not initialised: ${problems.join("; ")}` : undefined;
}

/** Where Git keeps the files shared by all worktrees of the repository at `top`. */
export async function commonDir(run: Run, top: string): Promise<string | undefined> {
  const done = await run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], top);
  return done.exitCode === 0 ? done.stdout.trim() : undefined;
}

/** Empties the submodules of the worktree `path` so that Git agrees to remove it; failures are left for the removal to report. */
export async function deinitSubmodules(run: Run, path: string) {
  await run(["git", "submodule", "deinit", "--force", "--all"], path);
}

/** Unregisters the worktree at `path` (`worktree remove`, which refuses a folder already gone) and prunes entries whose folder is gone. */
export async function removeWorktree(run: Run, top: string, path: string) {
  await run(["git", "worktree", "remove", "--force", path], top);
  await run(["git", "worktree", "prune"], top);
}

export async function deleteBranch(run: Run, top: string, branch: string) {
  if (await hasBranch(run, top, branch)) await run(["git", "branch", "-D", branch], top);
}
