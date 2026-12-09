// Real repositories, made in the home folder, for the tests of the isolated checkout: the scenarios run in a preview app
// (`worktree.preview.tsx`) because only a mounted desktop app may start programs. Each returns what went wrong.
import { canClone, clonerFor } from "./detect";
import { type Run, runOn } from "./git";
import { createWorktrees } from "./index";
import { localSystem } from "../system";

type Box = Awaited<ReturnType<typeof sandbox>>;

/**
 * `parent` is where the scratch folder goes (the home folder by default). `files` lets Git use the file protocol, which a
 * submodule clone from a local folder needs: set only here, in the scratch repositories, never in Koi.
 */
async function sandbox({ parent, files = false }: { parent?: string; files?: boolean } = {}) {
  const system = localSystem();
  const plain = runOn(system);
  const run: Run = files
    ? (argv, cwd) => {
        const at = argv.indexOf("git");
        return plain(at < 0 ? argv : [...argv.slice(0, at + 1), "-c", "protocol.file.allow=always", ...argv.slice(at + 1)], cwd);
      }
    : plain;
  const id = `.koi-test-worktree-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const base = `${parent ?? system.home}/${id}`;
  // Koi may write only under the home folder, so scratch elsewhere is made by the shell; `roots` always is under home.
  const outside = (path: string) => !path.startsWith(`${system.home}/`);
  const mkdir = async (path: string) => void (outside(path) ? await run(["sh", "-c", 'mkdir -p -- "$1"', "mkdir", path], system.home) : await system.makeFolder(path));
  await mkdir(base);
  const roots = parent ? `${system.home}/${id}` : base;
  const git = async (cwd: string, ...argv: string[]) => {
    const done = await run(["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...argv], cwd);
    if (done.exitCode !== 0) throw new Error(`git ${argv.join(" ")}: ${done.stderr}`);
    return done.stdout;
  };
  const write = async (path: string, content: string) =>
    void (outside(path) ? await run(["sh", "-c", 'printf %s "$2" > "$1"', "write", path, content], system.home) : await system.sandbox.writeTextFile({ path, content }));
  const read = (path: string) => system.sandbox.readTextFile({ path });
  const exists = async (path: string) => (await system.sandbox.stat({ path })) !== null;
  const remove = (...paths: string[]) => run(["sh", "-c", 'rm -rf -- "$@"', "rm", ...paths], system.home);
  return { system, run, base, roots, mkdir, git, write, read, exists, remove, done: () => remove(base, roots) };
}

async function project(box: Box) {
  const top = `${box.base}/app`;
  await box.mkdir(`${top}/src`);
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

async function inSandbox(name: string, body: (box: Box, check: ReturnType<typeof checks>) => Promise<void>, options?: Parameters<typeof sandbox>[0]) {
  const box = await sandbox(options);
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
    await box.mkdir(`${top}/dist`);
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
    const clones = cloner ? await canClone(box.system, box.run, cloner, `${box.roots}/wt`, ".koi-probe-test") : false;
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

// Submodules: scratch repositories under /var/tmp, whose submodules are cloned from local folders.
const scratch = { parent: "/var/tmp", files: true };

/** `app` with `vendor/lib`, which has `deps/leaf` in turn: all initialised in `app`, as a developer's checkout is. */
async function withSubmodules(box: Box) {
  const make = async (name: string, file: string) => {
    const folder = `${box.base}/${name}`;
    await box.mkdir(folder);
    await box.git(folder, "init", "-q", "-b", "main");
    await box.write(`${folder}/${file}`, `${name}\n`);
    await box.git(folder, "add", "-A");
    await box.git(folder, "commit", "-q", "-m", name);
    return folder;
  };
  const leaf = await make("leaf", "leaf.txt");
  const lib = await make("lib", "lib.txt");
  await box.git(lib, "submodule", "add", "-q", leaf, "deps/leaf");
  await box.git(lib, "commit", "-q", "-m", "add leaf");
  const top = await project(box);
  await box.git(top, "submodule", "add", "-q", lib, "vendor/lib");
  await box.git(top, "commit", "-q", "-m", "add lib");
  await box.git(top, "submodule", "update", "--init", "--recursive", "-q");
  return { top, lib, leaf };
}

const names = async (box: Box, folder: string) => (await box.run(["sh", "-c", 'ls -A -- "$1" 2>/dev/null; true', "ls", folder], box.base)).stdout.trim();

/** What a removed checkout must not leave in the repository: a worktree, `worktrees/<name>`, module data, a branch. */
async function leftovers(box: Box, top: string, branch: string, modulesBefore: string) {
  const listed = (await box.git(top, "worktree", "list", "--porcelain")).split("\n").filter((line) => line.startsWith("worktree "));
  return {
    worktrees: listed.length,
    admin: await names(box, `${top}/.git/worktrees`),
    modules: (await names(box, `${top}/.git/modules`)) === modulesBefore,
    branch: (await box.git(top, "branch", "--list", branch)).trim(),
  };
}
const noLeftovers = { worktrees: 1, admin: "", modules: true, branch: "" };

const submodulesCreatedAndRemoved = (name: string, clone: boolean) =>
  inSandbox(name, async (box, { is, has }) => {
    const { top } = await withSubmodules(box);
    const modules = await names(box, `${top}/.git/modules`);
    const worktrees = createWorktrees({ system: box.system, root: `${box.roots}/wt`, run: box.run, clone: () => clone });
    const made = await worktrees.prepare({ workspace: top, title: "subs", key: "k" });
    const cloner = clonerFor(box.system.os);
    const clones = clone && cloner ? await canClone(box.system, box.run, cloner, `${box.roots}/wt`, ".koi-probe-test") : false;
    is("strategy", made.strategy, clones ? "cow-clone" : "git-worktree");
    is("no warning", (made.note ?? "").includes("submodules not initialised"), false);
    is("submodule file", await box.read(`${made.path}/vendor/lib/lib.txt`), "lib\n");
    is("nested submodule file", await box.read(`${made.path}/vendor/lib/deps/leaf/leaf.txt`), "leaf\n");
    is("child is clean", await box.git(made.path, "status", "--porcelain", "--ignore-submodules=none"), "");
    // The submodule's Git data belongs to the worktree, and borrows objects from the repository's own.
    const gitdir = (await box.git(`${made.path}/vendor/lib`, "rev-parse", "--absolute-git-dir")).trim();
    has("submodule git dir is the worktree's", gitdir, "/worktrees/");
    has("objects borrowed", (await box.read(`${gitdir}/objects/info/alternates`)) ?? "", `${top}/.git/modules/`);
    is("the repository's modules are untouched", await names(box, `${top}/.git/modules`), modules);
    is("the repository is clean", await box.git(top, "status", "--porcelain", "--ignore-submodules=none"), "");
    is("settings list shows it clean", (await worktrees.list()).map((item) => [item.path, item.state]), [[made.path, "clean"]]);
    is("clean checkout removed", await worktrees.remove(made.path), { removed: true });
    is("settings list is empty again", await worktrees.list(), []);
    is("folder gone", await box.exists(made.path), false);
    is("marker gone", await box.exists(`${made.path}.json`), false);
    is("no leftovers", await leftovers(box, top, made.branch, modules), noLeftovers);
    is("the repository keeps its submodules", await box.read(`${top}/vendor/lib/deps/leaf/leaf.txt`), "leaf\n");
    is("again", (await worktrees.remove(made.path)).removed, false);
  }, scratch);

const submoduleDirtyKept = (name: string) =>
  inSandbox(name, async (box, { is, has }) => {
    const { top } = await withSubmodules(box);
    const modules = await names(box, `${top}/.git/modules`);
    const worktrees = createWorktrees({ system: box.system, root: `${box.roots}/wt`, run: box.run });
    const made = await worktrees.prepare({ workspace: top, title: "dirty subs", key: "k", ownerSession: "s" });
    const sweep = () => worktrees.sweep({ graceMs: 0, ownerGone: () => true, autoRemoveClean: true });
    const refused = async (what: string, part: string) => {
      is(`${what}: settings list`, (await worktrees.list()).map((item) => item.state !== "clean"), [true]);
      const res = await worktrees.remove(made.path);
      is(`${what}: refused`, res.removed, false);
      has(`${what}: reason`, res.removed ? "" : res.reason, part);
      is(`${what}: sweep keeps it`, (await sweep()).removed, []);
      is(`${what}: still there`, await box.exists(`${made.path}/vendor/lib/lib.txt`), true);
      is(`${what}: state`, (await worktrees.info(made.path))?.state, "kept");
    };
    // An edit inside the nested submodule.
    await box.write(`${made.path}/vendor/lib/deps/leaf/leaf.txt`, "edited\n");
    await refused("edited nested file", "uncommitted changes");
    await box.git(`${made.path}/vendor/lib/deps/leaf`, "checkout", "-q", "--", "leaf.txt");
    // An untracked file in the submodule.
    await box.write(`${made.path}/vendor/lib/scratch.txt`, "x\n");
    await refused("untracked file", "uncommitted changes");
    await box.remove(`${made.path}/vendor/lib/scratch.txt`);
    is("clean again", (await worktrees.info(made.path))?.state, "kept");
    // A commit in the submodule that no remote has, committed and recorded in the checkout's branch too.
    await box.write(`${made.path}/vendor/lib/new.txt`, "n\n");
    await box.git(`${made.path}/vendor/lib`, "add", "new.txt");
    await box.git(`${made.path}/vendor/lib`, "commit", "-q", "-m", "sub work");
    await box.git(made.path, "add", "vendor/lib");
    await box.git(made.path, "commit", "-q", "-m", "record");
    const res = await worktrees.remove(made.path);
    is("unpushed submodule commit: refused", res.removed, false);
    has("unpushed submodule commit: reason", res.removed ? "" : res.reason, "submodule commit");
    is("discard removes it", await worktrees.remove(made.path, { discard: true }), { removed: true });
    is("no leftovers", await leftovers(box, top, made.branch, modules), noLeftovers);
  }, scratch);

const submoduleDirNotThere = (name: string) =>
  inSandbox(name, async (box, { is }) => {
    const { top } = await withSubmodules(box);
    const modules = await names(box, `${top}/.git/modules`);
    const worktrees = createWorktrees({ system: box.system, root: `${box.roots}/wt`, run: box.run });
    const made = await worktrees.prepare({ workspace: top, title: "gone", key: "k" });
    await box.remove(made.path);
    is("removed by hand", await box.exists(made.path), false);
    is("removal still works", await worktrees.remove(made.path), { removed: true });
    is("no leftovers", await leftovers(box, top, made.branch, modules), noLeftovers);
    is("marker gone", await box.exists(`${made.path}.json`), false);
    is("again", (await worktrees.remove(made.path)).removed, false);
    // A hand-deleted checkout whose branch has commits keeps them unless discarded.
    const second = await worktrees.prepare({ workspace: top, title: "gone with work", key: "k2" });
    await box.write(`${second.path}/w.txt`, "w\n");
    await box.git(second.path, "add", "w.txt");
    await box.git(second.path, "commit", "-q", "-m", "w");
    await box.remove(second.path);
    is("commits keep the branch", (await worktrees.remove(second.path)).removed, false);
    is("discard", await worktrees.remove(second.path, { discard: true }), { removed: true });
    is("no leftovers after discard", await leftovers(box, top, second.branch, modules), noLeftovers);
  }, scratch);

const submodulesNotInMain = (name: string) =>
  inSandbox(name, async (box, { is, has }) => {
    const { top, lib } = await withSubmodules(box);
    // A clone whose submodules were never initialised: nothing to borrow, so they are fetched from their URLs.
    const bare = `${box.base}/bare`;
    await box.git(box.base, "clone", "-q", top, bare);
    const worktrees = createWorktrees({ system: box.system, root: `${box.roots}/wt`, run: box.run });
    const made = await worktrees.prepare({ workspace: bare, title: "fresh", key: "k" });
    is("initialised from the URL", await box.read(`${made.path}/vendor/lib/deps/leaf/leaf.txt`), "leaf\n");
    is("no warning", made.note, undefined);
    is("removed", await worktrees.remove(made.path), { removed: true });
    is("no leftovers", await leftovers(box, bare, made.branch, await names(box, `${bare}/.git/modules`)), noLeftovers);
    // The submodule's URL no longer answers: the checkout is still made, and says why.
    await box.remove(lib);
    const broken = await worktrees.prepare({ workspace: bare, title: "broken", key: "k2" });
    has("warning names the submodule", broken.note ?? "", "submodules not initialised: vendor/lib");
    is("the rest of the tree is there", await box.read(`${broken.path}/b.txt`), "committed b\n");
    is("the warning is kept", (await worktrees.info(broken.path))?.note, broken.note);
    is("removed", await worktrees.remove(broken.path), { removed: true });
    is("no leftovers", await leftovers(box, bare, broken.branch, await names(box, `${bare}/.git/modules`)), noLeftovers);
  }, scratch);

const symlinkEscapeRefused = (name: string) =>
  inSandbox(name, async (box, { is, has }) => {
    const outside = `${box.base}/outside`;
    await box.mkdir(outside);
    await box.write(`${outside}/keep.txt`, "keep\n");
    await box.mkdir(`${box.roots}/wt/app`);
    await box.run(["sh", "-c", 'ln -s -- "$1" "$2"', "ln", outside, `${box.roots}/wt/app/link`], box.base);
    const res = await createWorktrees({ system: box.system, root: `${box.roots}/wt`, run: box.run }).remove(`${box.roots}/wt/app/link`);
    is("refused", res.removed, false);
    has("reason", res.removed ? "" : res.reason, "outside");
    is("target untouched", await box.read(`${outside}/keep.txt`), "keep\n");
  }, scratch);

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
    ...(await submodulesCreatedAndRemoved("submodules, plain worktree", false)),
    ...(await submodulesCreatedAndRemoved("submodules, copy-on-write", true)),
    ...(await submoduleDirtyKept("submodule dirty kept")),
    ...(await submoduleDirNotThere("submodule checkout deleted by hand")),
    ...(await submodulesNotInMain("submodules not initialised in the repository")),
    ...(await symlinkEscapeRefused("symlink escape refused")),
  ];
}
