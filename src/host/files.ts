// What a host shows of its machine's files: one file's contents (`readFile`),
// and a workspace's uncommitted changes as git sees them (`changes`), a patch
// that `DiffView` draws with a list of its files. Both go through the machine's `System` (its sandbox: files read and
// git run there), so they are the same for this machine and another. Git runs as T3 Code runs it
// for its diff panel (renames found, no external diff or textconv, `a/` and
// `b/` prefixes whatever the user's config), against `HEAD`, or the empty tree
// in a repository with no commit yet. `git diff` leaves out untracked files,
// and T3 Code adds them through a temporary index; nsh runs git without an
// environment of the app's choosing, so each untracked file is written here as
// git would show a new file.
import type { DiffFileStatus } from "nsh/base";
import type { Experimental_SandboxSession as SandboxSession } from "@ai-sdk/provider-utils";
import { joinCommand } from "../harness/sandbox";
import type { System } from "./system";

/** A file's contents as `readFile` gives them: text, an image's bytes, or why it shows neither. */
export type FileContent =
  | { kind: "text"; text: string; size: number }
  | { kind: "image"; mediaType: string; data: string; size: number }
  | { kind: "binary"; size: number }
  | { kind: "too-large"; size: number; limit: number };

/** The most `readFile` reads: a text's bytes, an image's. */
export const fileLimits = { text: 1024 * 1024, image: 8 * 1024 * 1024 };

const imageTypes: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
  avif: "image/avif",
};

/** The image type `path`'s extension names, if any. */
export const imageType = (path: string): string | undefined => imageTypes[/\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase() ?? ""];

/** Bytes that read as binary: a NUL among the first 8000, as git decides. */
const isBinary = (bytes: Uint8Array) => bytes.subarray(0, 8000).includes(0);

function base64(bytes: Uint8Array) {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/**
 * The file at `path` on the machine of `sandbox`: its text, an image's bytes, or that it is binary or too large to
 * show. An image is base64'd here, on the caller's thread: `fileLimits.image` bounds that work.
 */
export async function readFileContent(sandbox: SandboxSession, path: string): Promise<FileContent> {
  const info = await sandbox.stat({ path });
  if (!info) throw new Error(`${path} doesn't exist`);
  if (info.type === "directory") throw new Error(`${path} is a folder`);
  const { size } = info;
  const mediaType = imageType(path);
  const limit = mediaType ? fileLimits.image : fileLimits.text;
  if (size > limit) return { kind: "too-large", size, limit };
  const bytes = await sandbox.readBinaryFile({ path });
  if (!bytes) throw new Error(`${path} doesn't exist`);
  if (mediaType) return { kind: "image", mediaType, data: base64(bytes), size };
  if (isBinary(bytes)) return { kind: "binary", size };
  return { kind: "text", text: new TextDecoder().decode(bytes), size };
}

/** `path` with its separators made `/` and `.` and `..` folded; none when it is not absolute. */
function absolute(path: string) {
  const drive = /^[a-zA-Z]:/.exec(path)?.[0] ?? "";
  const rest = path.slice(drive.length).replaceAll("\\", "/");
  if (!rest.startsWith("/")) return undefined;
  const parts: string[] = [];
  for (const part of rest.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return `${drive.toLowerCase()}/${parts.join("/")}`;
}

/**
 * Whether `path` is in one of the folders `roots` (or is one), once its `..` are folded: what a paired device may read
 * (`readFile`) of a host, whose roots are its home folder and its workspaces. Links are not followed: a link inside a
 * root counts as inside it.
 */
export function isWithin(path: string, roots: string[]) {
  const target = absolute(path);
  if (!target) return false;
  return roots.some((root) => {
    const folder = absolute(root);
    return folder !== undefined && (target === folder || target.startsWith(folder.endsWith("/") ? folder : `${folder}/`));
  });
}

/** A file of a workspace's changes, as `DiffView`'s `DiffFile` counts it. */
export type ChangedFile = { path: string; oldPath?: string; status: DiffFileStatus; binary: boolean; added: number; deleted: number };

/** A workspace's uncommitted changes: a patch of every file (`DiffView`'s `patch`) and its files; or that it is in no git repository. */
export type Changes =
  | { repo: true; patch: string; files: ChangedFile[]; /** Untracked files left out: too many to show. */ omitted?: number }
  | { repo: false };

/** The tree with nothing in it, which a repository's first changes compare with. */
const emptyTree = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const diffArgs = [
  "-c", "diff.suppressBlankEmpty=false",
  "-c", "core.quotePath=false",
  "diff", "--relative", "--find-renames", "--no-color", "--no-ext-diff", "--no-textconv", "--submodule=short", "--src-prefix=a/", "--dst-prefix=b/",
];
/** The untracked files shown at most, and the size of each that shows its lines. */
const untrackedLimits = { files: 300, bytes: 256 * 1024 };

/** The most output of a git command shown, and how long one may take. */
const gitLimits = { bytes: 8 * 1024 * 1024, timeoutMs: 20_000 };

/** What git answered: its exit code and output, whole. */
type GitResult = { code: number; stdout: string; stderr: string };

/** Runs git in `workspace`, from the machine's home folder (a sandbox runs programs only where the app may write). */
async function git({ sandbox, home }: Pick<System, "sandbox" | "home">, workspace: string, args: string[]): Promise<GitResult> {
  const missing = new Error("Git isn't installed on this machine");
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), gitLimits.timeoutMs);
  try {
    const result = await sandbox
      .run({ command: joinCommand(["git", "-C", workspace, ...args]), workingDirectory: home, abortSignal: timeout.signal, maxOutputLength: gitLimits.bytes })
      .then(undefined, (error: unknown) => {
        // A local sandbox cannot start a program that is not there; a remote shell answers 127 (below).
        throw typeof error === "object" && error && "code" in error && error.code === "ENOENT" ? missing : error;
      });
    if (timeout.signal.aborted) throw new Error("Git took too long");
    if (result.exitCode === 127) throw missing;
    if ((result.stdoutLength ?? result.stdout.length) > gitLimits.bytes) throw new Error("The changes are too large to show");
    return { code: result.exitCode, stdout: result.stdout, stderr: result.stderr };
  } finally {
    clearTimeout(timer);
  }
}

/** `workspace`'s uncommitted changes, staged or not, and its untracked files as added. */
export async function workspaceChanges(system: Pick<System, "sandbox" | "home">, workspace: string): Promise<Changes> {
  const inside = await git(system, workspace, ["rev-parse", "--is-inside-work-tree"]);
  if (inside.code !== 0 || inside.stdout.trim() !== "true") return { repo: false };
  const head = await git(system, workspace, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  const [tracked, untracked] = await Promise.all([
    git(system, workspace, [...diffArgs, head.code === 0 ? "HEAD" : emptyTree]),
    git(system, workspace, ["ls-files", "--others", "--exclude-standard", "-z"]),
  ]);
  if (tracked.code !== 0) throw new Error(tracked.stderr.trim() || "git diff failed");
  // `-z` ends every path with a NUL: what follows the last one is nothing (or the newline a sandbox's line reader adds).
  const paths = untracked.code === 0 ? untracked.stdout.split("\0").slice(0, -1).filter((path) => path && !path.endsWith("/")) : [];
  const shown = paths.slice(0, untrackedLimits.files);
  const added = await Promise.all(shown.map((path) => untrackedPatch(system.sandbox, workspace, path)));
  const patch = tracked.stdout + added.join("");
  return { repo: true, patch, files: patchFiles(patch), omitted: paths.length - shown.length || undefined };
}

/** An untracked file as `git diff` shows a new one: every line added, or binary (too large to show is said so too). */
async function untrackedPatch(sandbox: SandboxSession, workspace: string, path: string) {
  const header = `diff --git a/${path} b/${path}\nnew file mode 100644\n`;
  const binary = `${header}Binary files /dev/null and b/${path} differ\n`;
  const file = `${workspace}/${path}`;
  const info = await sandbox.stat({ path: file });
  if (info && info.size > untrackedLimits.bytes) return binary;
  const bytes = (await sandbox.readBinaryFile({ path: file })) ?? new Uint8Array();
  if (isBinary(bytes)) return binary;
  const text = new TextDecoder().decode(bytes);
  if (!text) return header;
  const lines = text.split("\n");
  const ended = text.endsWith("\n");
  if (ended) lines.pop();
  const body = lines.map((line) => `+${line}\n`).join("");
  return `${header}--- /dev/null\n+++ b/${path}\n@@ -0,0 +1${lines.length === 1 ? "" : `,${lines.length}`} @@\n${body}${ended ? "" : "\\ No newline at end of file\n"}`;
}

/** The files of a unified diff (`git diff`'s), in order, with their status and line counts. */
export function patchFiles(patch: string): ChangedFile[] {
  const files: ChangedFile[] = [];
  let file: ChangedFile | undefined;
  let inHunk = false;
  /** A path of a `---`/`+++` line or a header: without its `a/`/`b/`, none for /dev/null. */
  const pathOf = (text: string) => (text === "/dev/null" ? undefined : text.replace(/^[ab]\//, "").replace(/\t.*$/, ""));
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const names = line.slice("diff --git ".length);
      // `a/<path> b/<path>`: both the same, unless renamed (which says so below).
      const half = (names.length - 1) / 2;
      file = { path: names.slice(half + 1).replace(/^b\//, ""), status: "modified", binary: false, added: 0, deleted: 0 };
      files.push(file);
      inHunk = false;
      continue;
    }
    if (!file) continue;
    if (inHunk && /^[-+ \\]/.test(line)) {
      if (line.startsWith("+")) file.added++;
      else if (line.startsWith("-")) file.deleted++;
      continue;
    }
    inHunk = line.startsWith("@@");
    if (inHunk) continue;
    else if (line.startsWith("new file mode")) file.status = "added";
    else if (line.startsWith("deleted file mode")) file.status = "deleted";
    else if (line.startsWith("rename from ")) (file.status = "renamed", (file.oldPath = line.slice("rename from ".length)));
    else if (line.startsWith("rename to ")) file.path = line.slice("rename to ".length);
    else if (line.startsWith("copy from ")) (file.status = "copied", (file.oldPath = line.slice("copy from ".length)));
    else if (line.startsWith("copy to ")) file.path = line.slice("copy to ".length);
    else if (line.startsWith("Binary files ") || line === "GIT binary patch") file.binary = true;
    else if (line.startsWith("+++ ")) file.path = pathOf(line.slice(4)) ?? file.path;
    else if (line.startsWith("--- ") && file.status === "deleted") file.path = pathOf(line.slice(4)) ?? file.path;
  }
  return files;
}
