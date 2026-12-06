import { expect, open, test } from "nsh/test";

test("a real repository's changes through this machine's system: every kind of change, a repository with no commit, a folder that is none", async () => {
  const app = await open("./changes.preview.tsx", { platform: "linux" });
  await app.waitFor("text:done", { timeout: 60000 });
  const lines = app.texts();
  const of = (name: string) => JSON.parse(lines.find((line) => line.startsWith(`${name} `))?.slice(name.length + 1) ?? "null");
  expect(lines.find((line) => line.startsWith("failed"))).toBeUndefined();
  const repo = of("repo");
  expect(repo.fresh).toBe(true);
  expect(repo.open).toBe(true);
  expect(repo.omitted).toBeUndefined();
  const files: { path: string; oldPath?: string; status: string; binary: boolean; added: number; deleted: number }[] = repo.files;
  const byPath = Object.fromEntries(files.map((file) => [file.path, file]));
  expect(byPath["gone.txt"]).toMatchObject({ status: "deleted", deleted: 1 });
  expect(byPath["new.md"]).toMatchObject({ status: "renamed", oldPath: "old.md" });
  expect(byPath["src/a.ts"]).toMatchObject({ status: "modified", added: 2, deleted: 1 });
  expect(byPath["fresh.txt"]).toMatchObject({ status: "added", added: 2 });
  expect(byPath["logo.bin"]).toMatchObject({ status: "added", binary: true });
  // A file past the size that shows its lines is listed as binary.
  expect(byPath["big.txt"]).toMatchObject({ status: "added", binary: true });
  expect(of("young").sort()).toEqual(["loose.txt added", "staged.txt added"]);
  expect(of("capped")).toMatchObject({ stdout: "git" });
  expect(of("capped").stdoutLength).toBeGreaterThan(3);
  expect(of("plain")).toEqual({ repo: false });
});
