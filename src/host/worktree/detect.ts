// What this machine's filesystem lets a checkout share, found by trying it where the checkout will live rather than by
// naming the OS: one program per OS asks the filesystem to clone a file (APFS `clonefile`, a Linux reflink), and the
// answer is whether it did. Ideas from gabrielkoerich/git-cow and onnimonni/git-cow (both MIT); no code is taken.
import type { System } from "../system";
import type { Run } from "./git";

/** How a machine clones files: the program and flags that copy the sources named after `--` into a folder, sharing blocks. */
export type Cloner = readonly string[];

/**
 * The cloning copy of this OS, or none where Koi has no way to ask for one.
 * TODO(cow-optimize): ReFS and Dev Drive block cloning is `FSCTL_DUPLICATE_EXTENTS_TO_FILE`, which needs a native call
 * (git-cow's `win32.rs` shows it); Koi takes the plain `git worktree` there rather than add a Rust crate for one OS it
 * cannot test here. Reconsider with a Windows machine to measure on.
 */
export function clonerFor(os: string | undefined): Cloner | undefined {
  if (os === "linux") return ["cp", "-a", "--reflink=always", "--"];
  if (os === "macos") return ["cp", "-cRp", "--"];
}

const probeText = "koi\n".repeat(16 * 1024);

/**
 * Whether `folder`'s filesystem clones files with `cloner`: a 64 KiB file is cloned beside itself and both are removed.
 * Another volume than the repository's shows up when the real clone fails, not here.
 * Unverified on macOS: `cp -c` may copy when a clone is impossible instead of failing, which costs time but stays correct.
 */
// TODO(cow-optimize): macOS `cp -c` may copy where it cannot clone, so this probe can say yes where nothing is shared;
// compare the free space (`df`) before and after the probe, or call `clonefile` natively, to tell.
export async function canClone({ sandbox }: Pick<System, "sandbox">, run: Run, cloner: Cloner, folder: string, name: string): Promise<boolean> {
  const original = `${folder}/${name}`;
  const clone = `${folder}/${name}.clone`;
  try {
    await sandbox.writeTextFile({ path: original, content: probeText });
    const done = await run([...cloner.slice(0, -1), original, clone], folder);
    return done.exitCode === 0 && (await sandbox.stat({ path: clone }))?.size === probeText.length;
  } catch {
    return false;
  } finally {
    await Promise.all([sandbox.deleteFile({ path: original }), sandbox.deleteFile({ path: clone })]).then(undefined, () => {});
  }
}

/** Free bytes on the volume of `folder`; none where Koi cannot ask (Windows has no `df`). */
export async function freeBytes(run: Run, os: string | undefined, folder: string): Promise<number | undefined> {
  if (os === "windows") return undefined;
  const { exitCode, stdout } = await run(["df", "-Pk", folder], folder);
  const available = Number(stdout.trim().split("\n").at(-1)?.trim().split(/\s+/)[3]);
  return exitCode === 0 && Number.isFinite(available) ? available * 1024 : undefined;
}
