// A test-only app: `workspaceChanges` through this machine's own system, on real git repositories made (and removed)
// under the home folder: one with a commit and every kind of change, one with no commit yet, and a missing folder.
// Each line is `<name> <JSON>`. No agent runs.
import { mkdir, readdir, rmdir, unlink, writeFile } from "fs/promises";
import { mount, signal, Text, View } from "nsh";
import { homedir } from "os";
import { workspaceChanges } from "./files";
import { localSystem } from "./system";

const lines = signal<string[]>([]);
const report = (line: string) => lines.update((all) => [...all, line]);
const system = localSystem();

/** Runs git in `dir`, as a user with a name would. */
/** Removes `dir` and all it holds (git's read-only objects too: nsh grants no `rm`). */
const remove = async (dir: string): Promise<void> => {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) await remove(`${dir}/${entry.name}`);
    else await unlink(`${dir}/${entry.name}`);
  }
  await rmdir(dir);
};

const git = async (dir: string, ...args: string[]) => {
  const { exitCode, stderr } = await system.sandbox.run({ command: ["git", "-C", dir, "-c", "user.name=Koi", "-c", "user.email=koi@example.com", ...args].join(" "), workingDirectory: system.home });
  if (exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${stderr}`);
};

async function main() {
  const root = `${homedir()}/.koi-changes-${Date.now()}`;
  await mkdir(root);
  try {
    const repo = `${root}/repo`;
    await mkdir(`${repo}/src`, { recursive: true });
    await git(repo, "init", "-q");
    await writeFile(`${repo}/src/a.ts`, "one\ntwo\nthree\n");
    await writeFile(`${repo}/gone.txt`, "gone\n");
    await writeFile(`${repo}/old.md`, "# a title\n\nsome words that make the file similar enough to be a rename\n");
    await git(repo, "add", ".");
    await git(repo, "commit", "-q", "-m", "first");
    await writeFile(`${repo}/src/a.ts`, "one\n2\nthree\nfour\n");
    await git(repo, "rm", "-q", "gone.txt");
    await git(repo, "mv", "old.md", "new.md");
    await writeFile(`${repo}/fresh.txt`, "fresh\nlines\n");
    await writeFile(`${repo}/open.txt`, "no newline at the end");
    await writeFile(`${repo}/logo.bin`, new Uint8Array([0, 1, 2, 3]));
    await writeFile(`${repo}/big.txt`, "x".repeat(300 * 1024));
    const changes = await workspaceChanges(system, repo);
    report(`repo ${JSON.stringify(changes.repo ? { files: changes.files, omitted: changes.omitted, fresh: changes.patch.includes("+++ b/fresh.txt\n@@ -0,0 +1,2 @@\n+fresh\n+lines\n"), open: changes.patch.includes("\\ No newline at end of file") } : changes)}`);

    const young = `${root}/young`;
    await mkdir(young);
    await git(young, "init", "-q");
    await writeFile(`${young}/staged.txt`, "staged\n");
    await git(young, "add", "staged.txt");
    await writeFile(`${young}/loose.txt`, "loose\n");
    const first = await workspaceChanges(system, young);
    report(`young ${JSON.stringify(first.repo ? first.files.map((file) => `${file.path} ${file.status}`) : first)}`);

    // The sandbox keeps only `maxOutputLength` of an output, and says how long it was.
    const { stdout, stdoutLength } = await system.sandbox.run({ command: "git --version", maxOutputLength: 3 });
    report(`capped ${JSON.stringify({ stdout, stdoutLength })}`);

    report(`plain ${JSON.stringify(await workspaceChanges(system, `${root}/missing`))}`);
  } catch (error) {
    report(`failed ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await remove(root).catch((error) => report(`left ${root} ${error}`));
    report("done");
  }
}
void main();

mount(() => <View>{lines().map((line) => <Text>{line}</Text>)}</View>);
