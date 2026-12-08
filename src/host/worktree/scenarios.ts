// Real repositories, made in the home folder, for the tests of the isolated checkout: the scenarios run in a preview app
// (`worktree.preview.tsx`) because only a mounted desktop app may start programs. Each returns what went wrong.
import { canClone, clonerFor } from "./detect";
import { runOn } from "./git";
import { createWorktrees } from "./index";
import { localSystem } from "../system";

type Box = Awaited<ReturnType<typeof sandbox>>;

async function sandbox() {
  const system = localSystem();
  const run = runOn(system);
  const base = `${system.home}/.koi-test-worktree-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  await system.makeFolder(base);
  const git = async (cwd: string, ...argv: string[]) => {
    const done = await run(["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...argv], cwd);
    if (done.exitCode !== 0) throw new Error(`git ${argv.join(" ")}: ${done.stderr}`);
    return done.stdout;
  };
  const write = (path: string, content: string) => system.sandbox.writeTextFile({ path, content });
  const read = (path: string) => system.sandbox.readTextFile({ path });
  const exists = async (path: string) => (await system.sandbox.stat({ path })) !== null;
  const remove = (...paths: string[]) => run(["sh", "-c", 'rm -rf -- "$@"', "rm", ...paths], system.home);
  return { system, run, base, git, write, read, exists, remove, done: () => remove(base) };
}

async function project(box: Box) {
  const top = `${box.base}/app`;
  await box.system.makeFolder(`${top}/src`);
  await box.git(top, "init", "-q", "-b", "main");
  await box.write(`${top}/.gitignore`, "dist/\n.env\n");
  await box.write(`${top}/src/a.txt`, "committed a\n");
  await box.write(`${top}/b.txt`, "committed b\n");
  await box.write(`${top}/gone.txt`, "committed gone\n");
  await box.git(top, "add", "-A");
  await box.git(top, "commit", "-q", "-m", "first");
  return top;
}

/** Collects what differs from what was expected. */
function checks() {
  const failures: string[] = [];
  return {
    failures,
    is(what: string, actual: unknown, expected: unknown) {
      if (JSON.stringify(actual) !== JSON.stringify(expected)) failures.push(`${what}: got ${JSON.stringify(actual)}, wanted ${JSON.stringify(expected)}`);
    },
    has(what: string, actual: string, part: string) {
      if (!actual.includes(part)) failures.push(`${what}: ${JSON.stringify(actual)} lacks ${JSON.stringify(part)}`);
    },
  };
}

async function inSandbox(name: string, body: (box: Box, check: ReturnType<typeof checks>) => Promise<void>) {
  const box = await sandbox();
  const check = checks();
  try {
    await body(box, check);
  } catch (error) {
    check.failures.push(`${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await box.done();
  }
  return check.failures.map((failure) => `${name}: ${failure}`);
}

const headOnly = (name: string) =>
  inSandbox(name, async (box, { is, has }) => {
    const top = await project(box);
    const head = (await box.git(top, "rev-parse", "HEAD")).trim();
    // The parent has an edit, a deleted file, an untracked file and ignored files that must not reach the child.
    await box.write(`${top}/src/a.txt`, "EDITED\n");
    await box.remove(`${top}/gone.txt`);
    await box.write(`${top}/new.txt`, "untracked\n");
    await box.write(`${top}/.env`, "SECRET=1\n");
    await box.system.makeFolder(`${top}/dist`);
    await box.write(`${top}/dist/out.js`, "built\n");
    const before = await box.git(top, "status", "--porcelain", "--ignored");
    const index = await box.read(`${top}/.git/index`);

    // Off (the default), the plain worktree is made even where this filesystem clones.
    const plain = await createWorktrees({ system: box.system, root: `${box.base}/plain` }).prepare({ workspace: top, title: "Plain", key: "plain" });
    is("off: strategy", plain.strategy, "git-worktree");
    is("off: no note", plain.note, undefined);
    const worktrees = createWorktrees({ system: box.system, root: `${box.base}/wt`, clone: () => true });
    const made = await worktrees.prepare({ workspace: top, title: "Try it", key: "request-1" });

    // The cloning copy is used exactly where this filesystem clones, the plain worktree elsewhere.
    const cloner = clonerFor(box.system.os);
    const clones = cloner ? await canClone(box.system, box.run, cloner, `${box.base}/wt`, ".koi-probe-test") : false;
    is("strategy", made.strategy, clones ? "cow-clone" : "git-worktree");
    is("commit", made.commit, head);
    has("branch", made.branch, "koi/try-it-");
    is("child HEAD", (await box.git(made.path, "rev-parse", "HEAD")).trim(), head);
    is("child branch", (await box.git(made.path, "rev-parse", "--abbrev-ref", "HEAD")).trim(), made.branch);
    is("edited file is committed text", await box.read(`${made.path}/src/a.txt`), "committed a\n");
    is("parent's deletion is restored", await box.read(`${made.path}/gone.txt`), "committed gone\n");
    is("untracked file stays out", await box.exists(`${made.path}/new.txt`), false);
    is("ignored .env stays out", await box.exists(`${made.path}/.env`), false);
    is("ignored folder stays out", await box.exists(`${made.path}/dist`), false);
    is("child is clean", await box.git(made.path, "status", "--porcelain"), "");

    is("parent status", await box.git(top, "status", "--porcelain", "--ignored"), before);
    is("parent index", await box.read(`${top}/.git/index`), index);
    is("parent edit", await box.read(`${top}/src/a.txt`), "EDITED\n");

    is("same key, same checkout", await worktrees.prepare({ workspace: top, title: "Try it", key: "request-1" }), made);
    const second = await worktrees.prepare({ workspace: top, title: "Try it", key: "request-2" });
    is("another task gets its own branch", second.branch !== made.branch && second.path !== made.path, true);

    // Removal is refused while the child has unsaved work, and done on request.
    await box.write(`${made.path}/work.txt`, "child work\n");
    const uncommitted = await worktrees.remove(made.path);
    is("uncommitted work refuses", uncommitted.removed, false);
    is("it is still there", await box.exists(made.path), true);
    await box.git(made.path, "add", "work.txt");
    await box.git(made.path, "commit", "-q", "-m", "child");
    const unmerged = await worktrees.remove(made.path);
    is("unmerged commit refuses", unmerged.removed, false);
    has("reason names the commit", unmerged.removed ? "" : unmerged.reason, "1 commit");
    is("discard removes", await worktrees.remove(made.path, { discard: true }), { removed: true });
    is("folder gone", await box.exists(made.path), false);
    is("branch gone", (await box.git(top, "branch", "--list", made.branch)).trim(), "");
    is("a clean checkout goes without asking", await worktrees.remove(second.path), { removed: true });
    is("removing it twice says no", (await worktrees.remove(second.path)).removed, false);
  });

const crashSwept = (name: string) =>
  inSandbox(name, async (box, { is }) => {
    const top = await project(box);
    const worktrees = createWorktrees({ system: box.system, root: `${box.base}/wt`, clone: () => true });
    const made = await worktrees.prepare({ workspace: top, title: "crash", key: "k" });
    // As if it stopped before the child was handed the checkout.
    const marker = JSON.parse((await box.read(`${made.path}.json`)) ?? "{}");
    await box.write(`${made.path}.json`, JSON.stringify({ ...marker, state: "creating" }));
    const swept = await worktrees.sweep({ graceMs: 0 });
    is("swept", swept.removed, [made.path]);
    is("folder gone", await box.exists(made.path), false);
    is("marker gone", await box.exists(`${made.path}.json`), false);
    is("branch gone", (await box.git(top, "branch", "--list", made.branch)).trim(), "");
    const again = await worktrees.sweep({ graceMs: 0 });
    is("nothing left", again.removed, []);
  });

const lostFile = (name: string) =>
  inSandbox(name, async (box, { is }) => {
    const top = await project(box);
    await box.remove(`${top}/b.txt`, `${top}/gone.txt`);
    const made = await createWorktrees({ system: box.system, root: `${box.base}/wt`, clone: () => true }).prepare({ workspace: top, title: "lost", key: "k" });
    is("a top-level file the parent lost", await box.read(`${made.path}/b.txt`), "committed b\n");
  });

const orphanCleanRemoved = (name: string) =>
  inSandbox(name, async (box, { is, has }) => {
    const top = await project(box);
    const worktrees = createWorktrees({ system: box.system, root: `${box.base}/wt` });
    const made = await worktrees.prepare({ workspace: top, title: "done", key: "k1", ownerSession: "s1" });
    const swept = await worktrees.sweep({ graceMs: 0, ownerGone: (id) => id === "s1", autoRemoveClean: true });
    is("clean orphan removed", swept.removed, [made.path]);
    is("folder gone", await box.exists(made.path), false);
    is("marker gone", await box.exists(`${made.path}.json`), false);
  });

const dirtyKept = (name: string) =>
  inSandbox(name, async (box, { is, has }) => {
    const top = await project(box);
    const worktrees = createWorktrees({ system: box.system, root: `${box.base}/wt` });
    const made = await worktrees.prepare({ workspace: top, title: "dirty", key: "k2", ownerSession: "s2" });
    await box.write(`${made.path}/scratch.txt`, "work\n");
    const swept = await worktrees.sweep({ graceMs: 0, ownerGone: (id) => id === "s2", autoRemoveClean: true });
    is("not removed", swept.removed, []);
    is("kept", swept.kept.length, 1);
    has("summary", swept.kept[0]?.summary ?? "", "uncommitted");
    is("folder still there", await box.exists(made.path), true);
    const info = await worktrees.info(made.path);
    is("marked kept", info?.state, "kept");
  });

const unmergedKept = (name: string) =>
  inSandbox(name, async (box, { is, has }) => {
    const top = await project(box);
    const worktrees = createWorktrees({ system: box.system, root: `${box.base}/wt` });
    const made = await worktrees.prepare({ workspace: top, title: "commits", key: "k3", ownerSession: "s3" });
    await box.write(`${made.path}/c.txt`, "child\n");
    await box.git(made.path, "add", "c.txt");
    await box.git(made.path, "commit", "-q", "-m", "child");
    const swept = await worktrees.sweep({ graceMs: 0, ownerGone: () => true, autoRemoveClean: true });
    is("not removed", swept.removed, []);
    has("commit summary", swept.kept[0]?.summary ?? "", "commit");
  });

const pathEscapeRefused = (name: string) =>
  inSandbox(name, async (box, { is, has }) => {
    const top = await project(box);
    const worktrees = createWorktrees({ system: box.system, root: `${box.base}/wt` });
    const res = await worktrees.remove("/tmp/not-koi-root");
    is("refused", res.removed, false);
    has("reason", res.removed ? "" : res.reason, "outside");
  });

const idempotentRemove = (name: string) =>
  inSandbox(name, async (box, { is }) => {
    const top = await project(box);
    const worktrees = createWorktrees({ system: box.system, root: `${box.base}/wt` });
    const made = await worktrees.prepare({ workspace: top, title: "idem", key: "k4" });
    is("first remove", (await worktrees.remove(made.path)).removed, true);
    is("second remove no-op", (await worktrees.remove(made.path)).removed, false);
  });

const cleanKeptWhenAutoOff = (name: string) =>
  inSandbox(name, async (box, { is, has }) => {
    const top = await project(box);
    const worktrees = createWorktrees({ system: box.system, root: `${box.base}/wt` });
    const made = await worktrees.prepare({ workspace: top, title: "off", key: "k5", ownerSession: "s5" });
    const swept = await worktrees.sweep({ graceMs: 0, ownerGone: () => true, autoRemoveClean: false });
    is("not removed", swept.removed, []);
    is("kept", swept.kept.length, 1);
    has("reason", swept.kept[0]?.summary ?? "", "auto-remove disabled");
    is("folder remains", await box.exists(made.path), true);
  });

/** Every scenario in turn; the failures, none when all held. */
export async function scenarios(): Promise<string[]> {
  return [
    ...(await headOnly("HEAD only")),
    ...(await crashSwept("crash")),
    ...(await lostFile("lost file")),
    ...(await orphanCleanRemoved("orphan clean removed")),
    ...(await dirtyKept("dirty kept")),
    ...(await unmergedKept("unmerged kept")),
    ...(await pathEscapeRefused("path escape refused")),
    ...(await idempotentRemove("idempotent remove")),
    ...(await cleanKeptWhenAutoOff("clean kept when auto off")),
  ];
}
