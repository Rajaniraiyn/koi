// Isolated checkouts for delegated tasks (`isolation: "worktree"`): a new branch in a new worktree of the repository,
// started from the HEAD commit of the checkout the task was delegated from. Uncommitted edits stay out, and the
// delegating working tree and index are never written. Where the filesystem can clone files (APFS, btrfs, XFS with
// reflinks, ZFS 2.2+), the worktree is filled by cloning the tracked files, which shares their blocks; elsewhere it is a
// plain `git worktree add`. Both share one object store. A repository's submodules are initialised in the new checkout
// (borrowing the objects of the ones its own checkout has cloned) and deinitialised before the checkout is removed. Runs on the machine that holds the checkout, so a child on a
// paired machine is prepared there from that machine's own clone of the repository.
import { z } from "zod";
import type { System } from "../system";
import { canClone, clonerFor, freeBytes } from "./detect";
import { cloneInto } from "./clone";
import { addWorktree, commonDir, deinitSubmodules, deleteBranch, freeBranch, initSubmodules, inspect, type Run, removeWorktree, runOn, type Unsaved, unmerged, unsaved } from "./git";

export type Strategy = "cow-clone" | "git-worktree";

export const checkoutSchema = z.object({
  path: z.string(),
  branch: z.string(),
  /** The commit the branch started at. */
  commit: z.string(),
  /** The repository's working tree the checkout was made from. */
  repository: z.string(),
  strategy: z.enum(["cow-clone", "git-worktree"]),
  /** Why a cloning copy was not used, when it was expected. */
  note: z.string().optional(),
});
export type Checkout = z.infer<typeof checkoutSchema>;

/** Kept beside each worktree (`<path>.json`), so a crash leaves a trace: `creating` is a checkout nobody was handed. */
const markerSchema = checkoutSchema.extend({
  state: z.enum(["creating", "ready"]),
  createdAt: z.number(),
  /** The local session that uses this checkout (a delegated child). Absent for older markers. */
  ownerSession: z.string().optional(),
  /** The delegating task id, when this checkout belongs to a delegated task. */
  taskId: z.string().optional(),
  /** Set when automatic cleanup kept a dirty/orphaned checkout for the user to decide. */
  kept: z.object({ reason: z.string(), summary: z.string(), at: z.number() }).optional(),
});
export type Marker = z.infer<typeof markerSchema>;

/** A request that cannot be met, with what to do instead. */
export class Refused extends Error {
  constructor(message: string, readonly next: string) {
    super(message);
    this.name = "Refused";
  }
}

export type PrepareRequest = {
  /** The repository's checkout the task was delegated from. */
  workspace: string;
  /** Names the branch and folder. */
  title: string;
  /** Identifies the task: the same key finds the checkout the first call made. */
  key: string;
  /** The local session that owns this checkout (a delegated child). Recorded for restart-safe cleanup. */
  ownerSession?: string;
  /** The delegating task id, when this checkout belongs to a delegated task. */
  taskId?: string;
};

export type Removal = { removed: true } | { removed: false; reason: string; kept?: boolean };

export type WorktreeState = "creating" | "clean" | "dirty" | "kept" | "missing";

export type WorktreeInfo = {
  path: string;
  branch: string;
  repository: string;
  strategy: Strategy;
  note?: string;
  createdAt: number;
  ownerSession?: string;
  taskId?: string;
  state: WorktreeState;
  /** Present when dirty/kept. */
  summary?: string;
  uncommitted?: number;
  commits?: number;
  sizeBytes?: number;
};

export type SweepReport = { removed: string[]; kept: WorktreeInfo[]; pruned: boolean };

type Options = {
  system: Pick<System, "sandbox" | "home" | "os" | "makeFolder">;
  /** Where checkouts live; on the volume that should clone, so under the home folder by default. */
  root?: string;
  run?: Run;
  /** The machine's "Copy-on-write checkouts" setting, read for each checkout; off unless it says on. */
  clone?: () => boolean;
};

const MiB = 1024 * 1024;
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24).replace(/-+$/, "") || "task";
const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? "repository";
/** Six hex digits that tell two tasks (or two repositories) of the same title apart. */
const digest = (text: string) => {
  let hash = 0x811c9dc5;
  for (const char of text) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, "0").slice(0, 6);
};
const resolveFolder = (path: string) => path.replace(/[\\/]+$/, "").replace(/\\/g, "/");

export function createWorktrees({ system, root = `${system.home}/.koi/worktrees`, run = runOn(system), clone = () => false }: Options) {
  const { sandbox } = system;
  const cloner = clonerFor(system.os);
  const probes = new Map<string, Promise<boolean>>();
  const clones = (folder: string) => {
    if (!cloner) return Promise.resolve(false);
    const known = probes.get(folder) ?? canClone(system, run, cloner, folder, `.koi-probe-${digest(`${Date.now()}${Math.random()}`)}`);
    probes.set(folder, known);
    return known;
  };

  const markerAt = async (path: string): Promise<Marker | undefined> => {
    const text = await sandbox.readTextFile({ path: `${path}.json` });
    const parsed = text === null || text === undefined ? undefined : markerSchema.safeParse(JSON.parse(text));
    return parsed?.success ? parsed.data : undefined;
  };
  const keep = (marker: Marker) => sandbox.writeTextFile({ path: `${marker.path}.json`, content: JSON.stringify(marker) });
  const keepMarker = keep;
  const erase = async (path: string) => {
    const command = system.os === "windows" ? ["cmd", "/c", "rmdir", "/s", "/q", path] : ["sh", "-c", 'rm -rf -- "$1"', "rm", path];
    await run(command, system.home);
  };
  /** The folders under `<git dir>/worktrees` that belong to the worktree at `path` (a submodule's Git data lives inside them). */
  async function adminDirs(common: string, path: string): Promise<string[]> {
    const found: string[] = [];
    for (const entry of (await sandbox.listDirectory({ path: `${common}/worktrees` })) ?? []) {
      const dir = `${common}/worktrees/${entry.name}`;
      const pointer = await sandbox.readTextFile({ path: `${dir}/gitdir` });
      if (pointer && resolveFolder(pointer.trim()) === `${resolveFolder(path)}/.git`) found.push(dir);
    }
    return found;
  }
  /**
   * Takes a checkout apart: submodules deinitialised (Git refuses to remove a worktree that has them), the worktree
   * unregistered, its folder erased whatever strategy made it (a clone's nested `.git` files go with it), Git's
   * bookkeeping for it (`worktrees/<name>`, with the submodule Git data inside) erased, stale entries pruned, and the
   * branch deleted unless `keepBranch`. Safe to repeat and to run when the folder is already gone.
   */
  async function teardown(marker: Marker, { keepBranch = false }: { keepBranch?: boolean } = {}) {
    const common = await commonDir(run, marker.repository);
    const admin = common ? await adminDirs(common, marker.path) : [];
    if (await sandbox.stat({ path: marker.path })) {
      await deinitSubmodules(run, marker.path);
      await removeWorktree(run, marker.repository, marker.path);
    }
    await erase(marker.path);
    // Only what Git put under its own `worktrees` folder, found by what it points at, is ever erased here.
    for (const dir of admin) if (common && dir.startsWith(`${common}/worktrees/`) && !dir.includes("..")) await erase(dir);
    await run(["git", "worktree", "prune"], marker.repository);
    if (!keepBranch) await deleteBranch(run, marker.repository, marker.branch);
  }
  /** A checkout nobody was handed: its worktree, folder, branch and marker go. */
  async function discard(marker: Marker) {
    await teardown(marker).catch(() => {});
    await sandbox.deleteFile({ path: `${marker.path}.json` });
  }
  const unsavedSummary = ({ uncommitted, commits, submoduleCommits }: Unsaved, branch: string) =>
    [
      uncommitted ? "uncommitted changes" : "",
      commits ? `${commits} commit${commits === 1 ? "" : "s"} on ${branch} that no other branch has` : "",
      submoduleCommits ? `${submoduleCommits} submodule commit${submoduleCommits === 1 ? "" : "s"} no remote has` : "",
    ].filter(Boolean).join(" and ");

  const insideRoot = (path: string) => {
    const want = resolveFolder(root);
    const got = resolveFolder(path);
    return got === want || got.startsWith(`${want}/`);
  };

  const safePath = (path: string) => {
    if (!insideRoot(path)) return { ok: false as const, reason: `${path} is outside the Koi worktrees root` };
    // Refuse paths that resolve through symlinks outside root.
    return { ok: true as const };
  };

  async function safeReal(path: string): Promise<{ ok: true; real: string } | { ok: false; reason: string }> {
    const base = safePath(path);
    if (!base.ok) return base;
    // Resolve final path (and nearest existing ancestor) to prevent symlink escapes.
    const want = resolveFolder(root);
    const probe = async (p: string) => {
      const out = await run(["sh", "-c", 'python3 -c "import os,sys; print(os.path.realpath(sys.argv[1]))" "$1" 2>/dev/null || readlink -f -- "$1" 2>/dev/null || echo ""', "rl", p], system.home);
      return out.exitCode === 0 ? resolveFolder(out.stdout.trim()) : "";
    };
    const real = await probe(path);
    if (real) {
      if (!(real === want || real.startsWith(`${want}/`))) return { ok: false, reason: `${path} resolves outside the Koi worktrees root` };
    } else {
      // Fall back to walking existing prefix.
      const parts = resolveFolder(path).split("/");
      let cur = "";
      for (const part of parts) {
        cur = cur ? `${cur}/${part}` : part || "/";
        if (!cur.startsWith("/")) cur = `/${cur}`;
        if (!(await sandbox.stat({ path: cur }))) break;
        const r = await probe(cur);
        if (r && !(r === want || r.startsWith(`${want}/`) || want.startsWith(`${r}/`))) {
          return { ok: false, reason: `${path} resolves outside the Koi worktrees root` };
        }
      }
    }
    // Also ensure root itself is real (no symlinked root escape).
    const rootReal = await probe(want);
    if (rootReal && real && !(real === rootReal || real.startsWith(`${rootReal}/`))) {
      return { ok: false, reason: `${path} resolves outside the Koi worktrees root` };
    }
    return { ok: true, real: resolveFolder(path) };
  }

  async function dirSize(path: string): Promise<number | undefined> {
    try {
      const out = await run(["sh", "-c", 'du -sb -- "$1" 2>/dev/null | cut -f1', "du", path], system.home);
      const n = Number(out.stdout.trim());
      return out.exitCode === 0 && Number.isFinite(n) ? n : undefined;
    } catch {
      return undefined;
    }
  }

  async function statusOf(marker: Marker): Promise<WorktreeInfo> {
    const exists = !!(await sandbox.stat({ path: marker.path }));
    const base: WorktreeInfo = {
      path: marker.path, branch: marker.branch, repository: marker.repository, strategy: marker.strategy,
      note: marker.note, createdAt: marker.createdAt, ownerSession: marker.ownerSession, taskId: marker.taskId,
      state: marker.state === "creating" ? "creating" : exists ? "clean" : "missing",
    };
    if (!exists || marker.state !== "ready") return base;
    try {
      const lost = await unsaved(run, marker.path, marker.branch, marker.commit);
      const { uncommitted, commits } = lost;
      const dirty = lost.uncommitted || lost.commits > 0 || lost.submoduleCommits > 0;
      const summary = dirty ? unsavedSummary(lost, marker.branch).replace(/ that no other branch has/, " not on another branch") : undefined;
      return { ...base, state: marker.kept ? "kept" : dirty ? "dirty" : "clean", summary: marker.kept?.summary ?? summary, uncommitted: uncommitted ? 1 : 0, commits, sizeBytes: await dirSize(marker.path) };
    } catch {
      return { ...base, state: marker.kept ? "kept" : "dirty", summary: marker.kept?.summary ?? "could not inspect checkout" };
    }
  }

  return {
    /** The checkout for `request`: made now, or the one an earlier call with the same key made. */
    async prepare({ workspace, title, key, ownerSession, taskId }: PrepareRequest): Promise<Checkout> {
      const found = await inspect(run, workspace);
      if ("refusal" in found) throw new Refused(found.refusal, found.next);
      const { repository } = found;
      // TODO(t3-parity): T3 hands Git-LFS repositories to its worktree toolkit; Koi refuses them: an LFS tree's files are
      // pointers a child does not expect. Reconsider with a user who needs them (a plain `git worktree add` with git-lfs).
      if (repository.lfs) throw new Refused(`${repository.top} uses Git LFS, whose files an isolated checkout does not fetch`, 'call again with `isolation: "shared"`, or ask the user to make the checkout');

      const id = `${slug(title)}-${digest(`${key}\n${repository.top}`)}`;
      const folder = `${root}/${nameOf(repository.top)}`;
      const path = `${folder}/${id}`;
      const earlier = await markerAt(path);
      if (earlier?.state === "ready" && (await sandbox.stat({ path }))) return checkoutSchema.parse(earlier);
      if (earlier) await discard(earlier);

      await system.makeFolder(folder);
      // TODO(cow-optimize): off by default because the clone is slower on large repositories (see docs/harness-tools.md,
      // "Isolated checkouts"): cloning is cheap, Git re-hashing every cloned file is not.
      const wanted = clone();
      const cow = wanted && (await clones(folder));
      const need = cow ? Math.max(64 * MiB, repository.bytes / 20) : Math.max(256 * MiB, repository.bytes * 1.5);
      const free = await freeBytes(run, system.os, folder);
      if (free !== undefined && free < need) {
        throw new Refused(`only ${Math.floor(free / MiB)} MiB are free where checkouts are kept (${folder}), and about ${Math.ceil(need / MiB)} MiB are needed`, 'free disk space, or call again with `isolation: "shared"`');
      }
      // TODO(t3-parity): T3 names the child's branch itself; Koi names it `koi/<title>-<id>` and never reuses a name,
      // so two tasks of one title cannot meet. Reconsider if the user wants to choose branch names.
      const branch = await freeBranch(run, repository.top, `koi/${id}`);
      const marker: Marker = { path, branch, commit: repository.head, repository: repository.top, strategy: cow ? "cow-clone" : "git-worktree", state: "creating", createdAt: Date.now(), ownerSession, taskId };
      await keep(marker);
      try {
        // TODO(t3-parity): T3 always makes a plain git worktree; Koi clones where the filesystem can, because a
        // large tree then costs metadata, not bytes. The result is the same tree; reconsider if a clone ever differs.
        let made: Checkout | undefined;
        let note: string | undefined;
        if (cow) {
          try {
            await addWorktree(run, repository.top, path, branch, repository.head, false);
            // TODO(cow-optimize): `settle` (git.ts) makes Git hash every cloned file once; copying the parent's index with
            // `core.checkStat=minimal` skips it (0.16 s measured) but the child's first default `git status` hashes anyway.
            await cloneInto(system, run, cloner ?? [], repository, path, `${path}.paths`);
            made = { ...marker };
          } catch (error) {
            // The repository may be on another volume than the checkouts: fall back, and say why.
            note = `cloning failed (${error instanceof Error ? error.message : String(error)}); made with git worktree`;
            await discard(marker);
            await keep(marker);
          }
        } else if (wanted) {
          note = cloner ? `Copy-on-write checkouts are on, but ${folder} does not clone files; made with git worktree` : `Copy-on-write checkouts are on, but Koi has no way to clone files on ${system.os ?? "this OS"}; made with git worktree`;
        }
        if (!made) {
          await addWorktree(run, repository.top, path, branch, repository.head, true);
          made = { ...marker, strategy: "git-worktree" };
        }
        // A repository's submodules are empty in a new worktree. A failure here leaves a usable checkout and says why.
        const warning = repository.submodules ? await initSubmodules(run, system.os, path, repository.top, async (folder) => !!(await sandbox.stat({ path: folder }))) : undefined;
        note = [note, warning].filter(Boolean).join("; ") || undefined;
        const ready: Marker = { ...made, note, state: "ready", createdAt: marker.createdAt };
        await keep(ready);
        return checkoutSchema.parse(ready);
      } catch (error) {
        await discard(marker);
        throw error;
      }
    },

    /**
     * Removes a checkout made here. Refused while it holds uncommitted changes or commits no other branch has, unless
     * `discard` says to lose them: nothing is deleted by accident. Only a checkout under this worktrees root is touched.
     */
    async remove(path: string, { discard: lose = false }: { discard?: boolean } = {}): Promise<Removal> {
      const safe = await safeReal(path);
      if (!safe.ok) return { removed: false, reason: safe.reason };
      const marker = await markerAt(path);
      if (!marker || marker.state !== "ready") return { removed: false, reason: `${path} is not a checkout Koi made` };
      // A folder deleted by hand still has its branch to protect: the commits are counted from the repository.
      const lost: Unsaved = (await sandbox.stat({ path }))
        ? await unsaved(run, path, marker.branch, marker.commit)
        : { uncommitted: false, commits: await unmerged(run, marker.repository, marker.branch).catch(() => 0), submoduleCommits: 0 };
      if ((lost.uncommitted || lost.commits || lost.submoduleCommits) && !lose) {
        return { removed: false, reason: `${path} has ${unsavedSummary(lost, marker.branch)}; merge or keep them, or remove it with discard` };
      }
      await teardown(marker);
      await sandbox.deleteFile({ path: `${path}.json` });
      return { removed: true };
    },

    /** List worktree checkouts known under the Koi root (markers). */
    async list(): Promise<WorktreeInfo[]> {
      const out: WorktreeInfo[] = [];
      for (const repository of (await sandbox.listDirectory({ path: root })) ?? []) {
        for (const entry of (await sandbox.listDirectory({ path: `${root}/${repository.name}` })) ?? []) {
          if (!entry.name.endsWith(".json")) continue;
          const marker = await markerAt(`${root}/${repository.name}/${entry.name.slice(0, -5)}`);
          if (!marker) continue;
          if (!insideRoot(marker.path)) continue;
          out.push(await statusOf(marker));
        }
      }
      return out.sort((a, b) => b.createdAt - a.createdAt);
    },

    async info(path: string): Promise<WorktreeInfo | undefined> {
      if (!insideRoot(path)) return undefined;
      const marker = await markerAt(path);
      return marker ? statusOf(marker) : undefined;
    },

    /** Record the owning local session for a checkout made earlier (target creates session after prepare). */
    async own(path: string, owner: { ownerSession: string; taskId?: string }): Promise<void> {
      if (!insideRoot(path)) return;
      const marker = await markerAt(path);
      if (!marker) return;
      await keepMarker({ ...marker, ownerSession: owner.ownerSession, taskId: owner.taskId ?? marker.taskId });
    },

    /** Mark a checkout as kept for user decision (dirty/unmerged/orphan). */
    async keep(path: string, reason: string, summary: string): Promise<void> {
      if (!insideRoot(path)) return;
      const marker = await markerAt(path);
      if (!marker) return;
      await keepMarker({ ...marker, kept: { reason, summary, at: Date.now() } });
    },

    /** Release ownership record (session gone). Does not remove files. */
    async release(path: string): Promise<void> {
      if (!insideRoot(path)) return;
      const marker = await markerAt(path);
      if (!marker) return;
      const { ownerSession: _o, taskId: _t, ...rest } = marker;
      await keepMarker(rest);
    },

    /**
     * Sweep orphan/finished checkouts under the Koi root.
     * - creating markers older than graceMs are discarded (crash leftovers).
     * - ready markers whose owner session is gone (per `ownerGone`) are removed when clean; kept when dirty/unmerged.
     * - only touches paths inside root and with a marker.
     */
    async sweep(opts: { graceMs?: number; ownerGone?: (session: string) => boolean; autoRemoveClean?: boolean } = {}): Promise<SweepReport> {
      const graceMs = opts.graceMs ?? 10 * 60 * 1000;
      const ownerGone = opts.ownerGone ?? (() => false);
      const autoRemoveClean = opts.autoRemoveClean ?? true;
      const removed: string[] = [];
      const keptItems: WorktreeInfo[] = [];
      let pruned = false;
      for (const repository of (await sandbox.listDirectory({ path: root })) ?? []) {
        for (const entry of (await sandbox.listDirectory({ path: `${root}/${repository.name}` })) ?? []) {
          if (!entry.name.endsWith(".json")) continue;
          const marker = await markerAt(`${root}/${repository.name}/${entry.name.slice(0, -5)}`);
          if (!marker) continue;
          if (!insideRoot(marker.path)) continue;
          if (marker.state === "creating") {
            if (Date.now() - marker.createdAt < graceMs) continue;
            await discard(marker);
            removed.push(marker.path);
            continue;
          }
          const orphan = marker.ownerSession ? ownerGone(marker.ownerSession) : false;
          const missing = !(await sandbox.stat({ path: marker.path }));
          if (missing) {
            // dir gone but marker remains: prune ref + delete marker/branch best effort
            // Its Git bookkeeping goes; the branch stays when it holds commits no other branch has.
            await teardown(marker, { keepBranch: (await unmerged(run, marker.repository, marker.branch).catch(() => 1)) > 0 }).catch(() => undefined);
            await Promise.resolve(sandbox.deleteFile({ path: `${marker.path}.json` })).catch(() => undefined);
            pruned = true;
            continue;
          }
          if (!orphan) continue;
          const info = await statusOf(marker);
          if (info.state === "clean" && autoRemoveClean) {
            const res = await this.remove(marker.path);
            if (res.removed) { removed.push(marker.path); continue; }
          }
          if (info.state === "clean" && !autoRemoveClean) {
            await this.keep(marker.path, "owner session ended", "clean checkout (auto-remove disabled)");
            keptItems.push({ ...info, state: "kept", summary: "clean checkout (auto-remove disabled)" });
            continue;
          }
          if (info.state === "dirty" || info.state === "kept" || info.state === "missing") {
            const summary = info.summary ?? "has changes";
            await this.keep(marker.path, "owner session ended with changes", summary);
            keptItems.push({ ...info, state: "kept", summary });
          }
        }
      }
      // prune git worktree metadata for repos we saw? best-effort global no-op here; callers may prune.
      if (removed.length || pruned) {
        // try pruning common repos from markers we touched is hard here; leave to git gc/worktree prune on next ops.
      }
      return { removed, kept: keptItems, pruned };
    },
  };
}
export type Worktrees = ReturnType<typeof createWorktrees>;
