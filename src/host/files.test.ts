import { expect, test } from "nsh/test";
import { type Answer, fakeSystem, type Script } from "./testing";
import { fileLimits, imageType, patchFiles, readFileContent, workspaceChanges } from "./files";
import { deferred } from "../lib/deferred";
import { isWithin } from "../lib/path";
import { folders } from "./workspaces";

/** `git diff HEAD` as `changes` runs it, in a repository with a deletion, a binary change, a rename and an edit. */
const patch = `diff --git a/gone.txt b/gone.txt
deleted file mode 100644
index 286c5f5..0000000
--- a/gone.txt
+++ /dev/null
@@ -1 +0,0 @@
-gone
diff --git a/logo.bin b/logo.bin
index bdc955b..8835708 100644
Binary files a/logo.bin and b/logo.bin differ
diff --git a/old.md b/new.md
similarity index 100%
rename from old.md
rename to new.md
diff --git a/src/a.ts b/src/a.ts
index 4cb29ea..ea14db2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 one
-two
+2
 three
+four
diff --git a/fresh.txt b/fresh.txt
new file mode 100644
--- /dev/null
+++ b/fresh.txt
@@ -0,0 +1 @@
+fresh
`;

test("a workspace's patch lists its files with git's status and their lines added and deleted", () => {
  expect(patchFiles(patch)).toEqual([
    { path: "gone.txt", status: "deleted", binary: false, added: 0, deleted: 1 },
    { path: "logo.bin", status: "modified", binary: true, added: 0, deleted: 0 },
    { path: "new.md", oldPath: "old.md", status: "renamed", binary: false, added: 0, deleted: 0 },
    { path: "src/a.ts", status: "modified", binary: false, added: 2, deleted: 1 },
    { path: "fresh.txt", status: "added", binary: false, added: 1, deleted: 0 },
  ]);
  expect(patchFiles("")).toEqual([]);
});

test("a file's extension says whether it previews as an image", () => {
  expect([imageType("a/logo.PNG"), imageType("icon.svg"), imageType("notes.md"), imageType("Makefile")]).toEqual(["image/png", "image/svg+xml", undefined, undefined]);
});

test("a path is within a root once its .. are folded; a relative path never is", () => {
  const roots = ["/home/me", "/srv/app/"];
  expect(isWithin("/home/me/notes.md", roots)).toBe(true);
  expect(isWithin("/srv/app", roots)).toBe(true);
  expect(isWithin("/home/me/../other/x", roots)).toBe(false);
  expect(isWithin("/home/meow/x", roots)).toBe(false);
  expect(isWithin("notes.md", roots)).toBe(false);
  expect(isWithin("C:\\Users\\me\\a.txt", ["c:/Users/me"])).toBe(true);
});

test("a file is read through the machine's sandbox: text, an image's bytes, binary, too large; a missing file or a folder fails", async () => {
  const { system } = fakeSystem({
    files: {
      "/w/a.md": "# hi\n",
      "/w/dot.png": new Uint8Array([1, 2, 3]),
      "/w/blob.dat": new Uint8Array([104, 0, 105]),
      "/w/huge.txt": new Uint8Array(fileLimits.text + 1).fill(97),
      "/w/huge.png": new Uint8Array(fileLimits.image + 1),
      "/w/src/b.ts": "b",
    },
  });
  const read = (path: string) => readFileContent(system.sandbox, path);
  expect(await read("/w/a.md")).toEqual({ kind: "text", text: "# hi\n", size: 5 });
  expect(await read("/w/dot.png")).toEqual({ kind: "image", mediaType: "image/png", data: "AQID", size: 3 });
  expect(await read("/w/blob.dat")).toEqual({ kind: "binary", size: 3 });
  expect(await read("/w/huge.txt")).toEqual({ kind: "too-large", size: fileLimits.text + 1, limit: fileLimits.text });
  expect(await read("/w/huge.png")).toEqual({ kind: "too-large", size: fileLimits.image + 1, limit: fileLimits.image });
  await expect(read("/w/none.txt")).rejects.toThrow("/w/none.txt doesn't exist");
  await expect(read("/w/src")).rejects.toThrow("/w/src is a folder");
});

test("the folders of a machine are what its sandbox lists, hidden ones only when asked for", async () => {
  const { system } = fakeSystem({ files: { "/w/zed/a": "", "/w/app/b": "", "/w/.git/HEAD": "", "/w/file.txt": "" } });
  expect(await folders(system.sandbox, "/w")).toEqual(["app", "zed"]);
  expect(await folders(system.sandbox, "/w", true)).toEqual([".git", "app", "zed"]);
  await expect(folders(system.sandbox, "/nowhere")).rejects.toThrow("/nowhere doesn't exist");
});

/** A script for git on a repository in `/w`: each subcommand's answer, and what it was asked. */
function gitScript(answers: { inside?: Answer; head?: Answer; diff?: Answer; untracked?: Answer }): Script {
  return (argv) => {
    if (argv[0] !== "git") return undefined;
    const args = argv.slice(3);
    if (args[0] === "rev-parse" && args[1] === "--is-inside-work-tree") return answers.inside ?? { stdout: "true\n" };
    if (args[0] === "rev-parse") return answers.head ?? { stdout: "abc\n" };
    if (args.includes("diff")) return answers.diff ?? { stdout: "" };
    if (args[0] === "ls-files") return answers.untracked ?? { stdout: "" };
    return undefined;
  };
}

test("changes are git's diff against HEAD, run from the home folder, with the untracked files as added", async () => {
  const diff = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-x\n+y\n";
  const { system, ran } = fakeSystem({
    files: { "/w/new.txt": "one\ntwo", "/w/pic.dat": new Uint8Array([0, 1]) },
    script: gitScript({ diff: { stdout: diff }, untracked: { stdout: "new.txt\0pic.dat\0sub/\0" } }),
  });
  const changes = await workspaceChanges(system, "/w");
  expect(changes.repo && changes.files.map(({ path, status, added, binary }) => [path, status, added, binary])).toEqual([
    ["a.ts", "modified", 1, false],
    ["new.txt", "added", 2, false],
    ["pic.dat", "added", 0, true],
  ]);
  expect(changes.repo && changes.patch).toContain("+two\n\\ No newline at end of file\n");
  expect(ran.every(({ argv, cwd }) => argv.slice(0, 3).join(" ") === "git -C /w" && cwd === system.home)).toBe(true);
  expect(ran.find(({ argv }) => argv.includes("diff"))?.argv.at(-1)).toBe("HEAD");
});

test("changes inspect at most eight untracked files at once and keep Git order and limits", async () => {
  const paths = Array.from({ length: 301 }, (_, i) => `file-${i}.txt`);
  const large = `/w/${paths[0]}`;
  const { system } = fakeSystem({
    files: Object.fromEntries(paths.map((path) => [`/w/${path}`, path === paths[0] ? new Uint8Array(256 * 1024 + 1) : path])),
    script: gitScript({ untracked: { stdout: paths.join("\0") + "\0" } }),
  });
  const firstStat = deferred<void>();
  const allowStat = deferred<void>();
  const secondRead = deferred<void>();
  const { stat, readBinaryFile } = system.sandbox;
  let active = 0;
  let peak = 0;
  const read: string[] = [];
  const changes = workspaceChanges({
    ...system,
    sandbox: {
      ...system.sandbox,
      async stat(options) {
        peak = Math.max(++active, peak);
        firstStat.resolve();
        await allowStat.promise;
        try {
          // Deliberately complete the first file after a later one.
          if (options.path === large) await secondRead.promise;
          return await stat(options);
        } finally {
          active--;
        }
      },
      async readBinaryFile(options) {
        peak = Math.max(++active, peak);
        try {
          read.push(options.path);
          return await readBinaryFile(options);
        } finally {
          active--;
          secondRead.resolve();
        }
      },
    },
  }, "/w");
  await firstStat.promise;
  allowStat.resolve();
  const result = await changes;
  expect(peak).toBe(8);
  expect(result.repo && result.files.map(({ path }) => path)).toEqual(paths.slice(0, 300));
  expect(result.repo && result.omitted).toBe(1);
  expect(result.repo && result.files[0].binary).toBe(true);
  expect(read.length).toBe(299);
  expect(read).not.toContain(large);
  expect(read).not.toContain(`/w/${paths[300]}`);
});

test("superseded changes stop their Git command and skip further commands", async () => {
  const { system } = fakeSystem();
  const started = deferred<AbortSignal>();
  const controller = new AbortController();
  let commands = 0;
  const source = {
    ...system,
    sandbox: {
      ...system.sandbox,
      run({ abortSignal }: Parameters<typeof system.sandbox.run>[0]) {
        commands++;
        return new Promise<{ exitCode: number; stdout: string; stderr: string }>((resolve) => {
          if (!abortSignal) throw new Error("Git is missing an abort signal");
          abortSignal.addEventListener("abort", () => resolve({ exitCode: 1, stdout: "", stderr: "" }), { once: true });
          started.resolve(abortSignal);
        });
      },
    },
  };
  const changes = workspaceChanges(source, "/w", controller.signal);
  const gitSignal = await started.promise;
  controller.abort(new Error("Superseded"));
  await expect(changes).rejects.toThrow("Superseded");
  await expect(workspaceChanges(source, "/w", controller.signal)).rejects.toThrow("Superseded");
  expect(gitSignal.aborted).toBe(true);
  expect(commands).toBe(1);
});

test("superseded changes stop scheduling untracked reads", async () => {
  const paths = Array.from({ length: 20 }, (_, i) => `file-${i}.txt`);
  const { system } = fakeSystem({ script: gitScript({ untracked: { stdout: paths.join("\0") + "\0" } }) });
  const firstStat = deferred<void>();
  const allowStat = deferred<void>();
  const controller = new AbortController();
  let stats = 0;
  let reads = 0;
  const changes = workspaceChanges({
    ...system,
    sandbox: {
      ...system.sandbox,
      async stat() {
        stats++;
        firstStat.resolve();
        await allowStat.promise;
        return { type: "file", size: 1 };
      },
      async readBinaryFile() {
        reads++;
        return new Uint8Array([97]);
      },
    },
  }, "/w", controller.signal);
  await firstStat.promise;
  controller.abort(new Error("Superseded"));
  allowStat.resolve();
  await expect(changes).rejects.toThrow("Superseded");
  expect(stats).toBe(8);
  expect(reads).toBe(0);
});

test("a repository with no commit compares with the empty tree; a folder that is no repository has no changes", async () => {
  const young = fakeSystem({ script: gitScript({ head: { exitCode: 1 } }) });
  expect((await workspaceChanges(young.system, "/w")).repo).toBe(true);
  expect(young.ran.find(({ argv }) => argv.includes("diff"))?.argv.at(-1)).toBe("4b825dc642cb6eb9a060e54bf8d69288fbee4904");
  const plain = fakeSystem({ script: gitScript({ inside: { exitCode: 128, stderr: "fatal: not a git repository\n" } }) });
  expect(await workspaceChanges(plain.system, "/w")).toEqual({ repo: false });
});

test("changes say so when git is missing, a local sandbox's ENOENT or a remote shell's 127", async () => {
  const local = fakeSystem({
    script: () => {
      throw Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT" });
    },
  });
  await expect(workspaceChanges(local.system, "/w")).rejects.toThrow("Git isn't installed on this machine");
  const remote = fakeSystem();
  await expect(workspaceChanges(remote.system, "/w")).rejects.toThrow("Git isn't installed on this machine");
});

test("changes say so when they are too large to show, and git's own failure is its message", async () => {
  const big = fakeSystem({ script: gitScript({ diff: { stdout: "+".repeat(8 * 1024 * 1024 + 1) } }) });
  await expect(workspaceChanges(big.system, "/w")).rejects.toThrow("The changes are too large to show");
  const broken = fakeSystem({ script: gitScript({ diff: { exitCode: 129, stderr: "fatal: bad revision\n" } }) });
  await expect(workspaceChanges(broken.system, "/w")).rejects.toThrow("fatal: bad revision");
});
