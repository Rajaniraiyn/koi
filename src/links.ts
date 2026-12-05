// The links in an agent's reply. A web or mail link opens in its app
// (`openUrl`). A file's (`README.md`, `docs/principles.md`, `src/app.ts:12`,
// `src/app.ts#L12`, an absolute path, a `file:` URL) is resolved against the
// session's workspace, on the machine that runs the agent: there it opens in
// the system's default app, as a file manager's double click does (`gio open`,
// macOS's `open`); a file that could run as a program (a script, an app, a
// launcher; one without an extension) is shown in its folder instead, and
// Windows always shows it selected in Explorer. nsh has no call that opens a
// local file (`openUrl` refuses `file:`), so the system's own opener runs, as
// `nsh.json` grants. On a phone or browser driving another machine the file is
// not here: its path is copied, and a toast says where it is.
import { Clipboard, openUrl, platform } from "nsh";
import { run } from "process";
import type { Host } from "./host";
import { notify } from "./ui/toast";

/** What a link points at: a page or app outside Koi, a file of the workspace's machine, or a place in the reply. */
export type LinkTarget = { kind: "url"; url: string } | { kind: "file"; path: string; line?: number } | { kind: "anchor" };

/** The schemes that open in another app (`nsh.json`'s `openUrl`). */
const schemes = ["http:", "https:", "mailto:"];

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** `path` with `.` and `..` folded and its separators made `/`; absolute when it was. */
export function normalize(path: string) {
  const drive = /^[a-zA-Z]:/.exec(path)?.[0] ?? "";
  const rest = path.slice(drive.length).replaceAll("\\", "/");
  const parts: string[] = [];
  for (const part of rest.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return `${drive}${rest.startsWith("/") ? "/" : ""}${parts.join("/")}`;
}

/** Where `url`, a link of a reply in `workspace` on a machine whose home is `home`, points. */
export function linkTarget(url: string, workspace: string, home: string): LinkTarget {
  if (url.startsWith("#")) return { kind: "anchor" };
  // A scheme of two letters or more (`C:\` is a drive), not a file's line (`README.md:12`).
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]+:)(?!\d+(?::\d+)?$)/.exec(url)?.[1]?.toLowerCase();
  if (scheme && scheme !== "file:") return { kind: "url", url };
  let path = scheme === "file:" ? decode(new URL(url).pathname).replace(/^\/([a-zA-Z]:)/, "$1") : decode(url);
  // A line: `#L12` (GitHub's, `#L12-L20`) or `:12` (`:12:5`, a compiler's).
  let line: number | undefined;
  const at = /(?:#L(\d+)(?:-L?\d+)?|:(\d+)(?::\d+)?)$/.exec(path);
  if (at) {
    line = Number(at[1] ?? at[2]);
    path = path.slice(0, at.index);
  }
  path = path.replace(/[?#].*$/, "");
  if (path === "~" || path.startsWith("~/")) path = `${home}${path.slice(1)}`;
  else if (!path.startsWith("/") && !/^[a-zA-Z]:[\\/]/.test(path)) path = `${workspace}/${path}`;
  return { kind: "file", path: normalize(path), line };
}

/** Whether `url` is one `openUrl` opens. */
export const opensOutside = (url: string) => schemes.some((scheme) => url.toLowerCase().startsWith(scheme));

const nameOf = (path: string) => path.split("/").filter(Boolean).pop() ?? path;
const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";

/** Files the system would run rather than show: opened, they would act. Shown in their folder instead. */
const runs = /\.(app|command|tool|sh|bash|zsh|fish|desktop|appimage|run|bin|exe|msi|bat|cmd|com|ps1|vbs|js|jse|wsf|lnk|scpt|jar|py|pl|rb)$/i;

/** The system's opener for `path`: open it in its default app, or (`reveal`) show it in its folder. */
function opener(path: string, reveal: boolean): [string, string[]] {
  if (platform.os === "macos") return ["open", reveal ? ["-R", path] : [path]];
  if (platform.os === "windows") return ["explorer", [`/select,${path.replaceAll("/", "\\")}`]];
  return ["gio", ["open", reveal ? folderOf(path) : path]];
}

/** Opens the file at `path` on this machine, or says why it could not. */
async function openFile(path: string, home: string) {
  const name = nameOf(path);
  const reveal = !/\.[^./]+$/.test(name) || runs.test(name);
  const [command, args] = opener(path, reveal);
  try {
    const { code, stderr } = await run(command, args, { cwd: home, timeoutMs: 10_000 });
    // Explorer reports failure even when it showed the file.
    if (code !== 0 && platform.os !== "windows") throw new Error(stderr);
  } catch {
    notify(`Couldn't open ${name}`, { tone: "error" });
  }
}

/**
 * Follows `url`, a link pressed in a reply of a session in `workspace` on `host`: a web or mail link in its app, a
 * file on the machine that runs the agent (when that is this one), else its path copied with where it is said.
 */
export async function followLink(host: Host, workspace: string, url: string) {
  const target = linkTarget(url, workspace, host.home);
  if (target.kind === "anchor") return;
  if (target.kind === "url") {
    if (!opensOutside(url)) return notify(`Koi doesn't open ${url.split(":")[0]} links`, { tone: "error" });
    const { opened } = await openUrl(url).catch(() => ({ opened: false }));
    if (!opened) notify(`No app opens ${url}`, { tone: "error" });
    return;
  }
  // A mirror's files are on the machine it drives.
  if (host.connection) {
    await Clipboard.writeText(target.path);
    return notify(`${nameOf(target.path)} is on ${host.name} · Path copied`);
  }
  await openFile(target.path, host.home);
}
