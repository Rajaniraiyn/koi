import { expect, open, test } from "nsh/test";
import { canClone, clonerFor, freeBytes } from "./detect";
import { createWorktrees, Refused } from "./index";
import { runOn, type Run } from "./git";
import { fakeSystem } from "../testing";

/** A machine in memory whose `git` and `cp` answer from `answers` (by the command's words), recording every command. */
function scripted(answers: Record<string, { exitCode?: number; stdout?: string; stderr?: string }>, os = "linux") {
  const machine = fakeSystem({ home: "/home/test", script: (argv) => Object.entries(answers).find(([prefix]) => argv.join(" ").startsWith(prefix))?.[1] });
  return { ...machine, system: { ...machine.system, os } };
}
const repo = { "git rev-parse --show-toplevel": { stdout: "/work/app\n" }, "git rev-parse --verify HEAD": { stdout: "abc123\n" }, "git ls-tree -r": { stdout: "100644 blob aa 10\ta.txt\0" }, "git -c core.quotePath=false ls-tree": { stdout: "a.txt\0" }, "git grep": { exitCode: 1 } };

test("a folder that is no Git repository is refused, with what to do", async () => {
  const { system } = scripted({ "git rev-parse --show-toplevel": { exitCode: 128 } });
  const error = await createWorktrees({ system }).prepare({ workspace: "/notes", title: "t", key: "k" }).catch((e: unknown) => e);
  expect(error instanceof Refused).toBe(true);
  expect(error instanceof Refused && error.message).toContain("not inside a Git repository");
  expect(error instanceof Refused && error.next).toContain("isolation: \"shared\"");
});

test("a repository with no commit or with LFS is refused", async () => {
  const none = scripted({ ...repo, "git rev-parse --verify HEAD": { exitCode: 128 } });
  await expect(createWorktrees({ system: none.system }).prepare({ workspace: "/work/app", title: "t", key: "k" })).rejects.toThrow("no commit yet");
  const lfs = scripted({ ...repo, "git grep": { stdout: "HEAD:.gitattributes\n" } });
  await expect(createWorktrees({ system: lfs.system }).prepare({ workspace: "/work/app", title: "t", key: "k" })).rejects.toThrow("Git LFS");
});

test("a repository with submodules gets a checkout; a submodule that cannot be initialised is named in the note, without a prompt", async () => {
  const answers = { ...repo, "git ls-tree -r": { stdout: "160000 commit bb -\tvendor/lib\0" }, "git rev-parse --verify --quiet": { exitCode: 1 }, "git worktree add": {}, "df": { stdout: "h\nx 1 1 99999999 1% /\n" }, "git ls-files": { stdout: "160000 bb 0\tvendor/lib\0" } };
  const failing = scripted({ ...answers, "sh": { exitCode: 1, stderr: "Cloning into 'vendor/lib'...\nfatal: could not read Username for 'https://example.com'\n" } });
  const made = await createWorktrees({ system: failing.system, root: "/home/test/wt" }).prepare({ workspace: "/work/app", title: "t", key: "k" });
  expect(made.strategy).toBe("git-worktree");
  expect(made.note).toContain("submodules not initialised: vendor/lib: fatal: could not read Username");
  const update = failing.ran.find(({ argv }) => argv.includes("submodule"));
  expect(update?.argv.slice(0, 2)).toEqual(["sh", "-c"]);
  expect(update?.argv[2]).toContain("GIT_TERMINAL_PROMPT=0");
  expect(update?.argv.slice(-4)).toEqual(["update", "--init", "--", "vendor/lib"]);
});

test("low disk space refuses before anything is made", async () => {
  const { system, ran } = scripted({ ...repo, "df": { stdout: "Filesystem 1024-blocks Used Available Capacity Mounted\n/dev/x 1000 900 100 90% /\n" } });
  await expect(createWorktrees({ system, root: "/home/test/wt" }).prepare({ workspace: "/work/app", title: "t", key: "k" })).rejects.toThrow("free");
  expect(ran.some(({ argv }) => argv.join(" ").startsWith("git worktree add"))).toBe(false);
});

test("with the setting off a plain worktree is made and nothing is probed", async () => {
  const { system, ran } = scripted({ ...repo, "git rev-parse --verify --quiet": { exitCode: 1 }, "git worktree add": {}, "df": { stdout: "h\nx 1 1 99999999 1% /\n" } });
  const made = await createWorktrees({ system, root: "/home/test/wt" }).prepare({ workspace: "/work/app", title: "t", key: "k" });
  expect(made.strategy).toBe("git-worktree");
  expect(made.note).toBeUndefined();
  expect(ran.some(({ argv }) => argv[0] === "cp")).toBe(false);
});

test("with the setting on, a filesystem that cannot clone gets a plain git worktree and the note says why", async () => {
  const { system, ran } = scripted({ ...repo, "git rev-parse --verify --quiet": { exitCode: 1 }, "git worktree add": {}, "cp": { exitCode: 1 }, "df": { stdout: "h\nx 1 1 99999999 1% /\n" } });
  const made = await createWorktrees({ system, root: "/home/test/wt", clone: () => true }).prepare({ workspace: "/work/app", title: "Fix the login bug!", key: "k" });
  expect(made.strategy).toBe("git-worktree");
  expect(made.note).toContain("Copy-on-write checkouts are on, but /home/test/wt/app does not clone files");
  expect(made.branch).toMatch(/^koi\/fix-the-login-bug-[0-9a-f]{6}$/);
  expect(made.commit).toBe("abc123");
  const add = ran.find(({ argv }) => argv[1] === "worktree");
  expect(add?.argv).toEqual(["git", "worktree", "add", "-q", "-b", made.branch, made.path, "abc123"]);
  expect(clonerFor("linux")).toContain("--reflink=always");
  expect(clonerFor("macos")).toContain("-cRp");
  // Windows has no clone in Koi: always the plain worktree, with no `cp` tried.
  expect(clonerFor("windows")).toBeUndefined();
  expect(clonerFor("android")).toBeUndefined();
});

test("with the setting on where Koi has no way to clone (Windows), the note says so", async () => {
  const { system } = scripted({ ...repo, "git rev-parse --verify --quiet": { exitCode: 1 }, "git worktree add": {} }, "windows");
  const made = await createWorktrees({ system, root: "/home/test/wt", clone: () => true }).prepare({ workspace: "/work/app", title: "t", key: "k" });
  expect(made.strategy).toBe("git-worktree");
  expect(made.note).toContain("no way to clone files on windows");
});

test("free space is not asked on Windows", async () => {
  const machine = scripted({});
  expect(await freeBytes(runOn(machine.system), "windows", "C:/")).toBeUndefined();
  expect(machine.ran).toHaveLength(0);
});

test("real repositories on this machine's filesystem: HEAD only, parent untouched, removal guarded, crash swept", async () => {
  const app = await open("./worktree.preview.tsx", { platform: "linux", width: 700, height: 500 });
  await app.waitFor("text:scenarios done", { timeout: 60_000 });
  expect(app.shows("text:failures none")).toBe(true);
});
