// The links in an agent's reply. A file's (`README.md`, `docs/principles.md`,
// `src/app.ts:12`, `src/app.ts#L12`, an absolute path, a `file:` URL) is
// resolved against the session's workspace, on the machine that runs the
// agent, and opens beside the conversation (its file panel, at its line), on a
// phone or another machine's mirror too: the host reads it. A page of a dev
// server (localhost, this network's addresses) opens in the browser panel, on
// a mirror at the host's address; a web or mail link anywhere else opens in its
// app (`openUrl`).
// A file panel also opens its file in the system's default app
// (`openExternally`), as a file manager's double click does (`gio open`,
// macOS's `open`); a file that could run as a program (a script, an app, a
// launcher; one without an extension) is shown in its folder instead, and
// Windows always shows it selected in Explorer. nsh has no call that opens a
// local file (`openUrl` refuses `file:`), so the system's own opener runs, as
// `nsh.json` grants. On a phone or browser driving another machine the file is
// not here: its path is copied, and a toast says where it is.
import { Clipboard, openUrl, platform } from "nsh";
import { run } from "process";
import type { Host } from "../host";
import { newPanelId, openPanelIn, panelsIn } from "../panels";
import { notify } from "../ui/toast";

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

/** Whether `url` is a page served on this machine or its network (a dev server's): `localhost`, a loopback, private or link-local address, a `.local` name. */
export function isLocalPage(url: string) {
  let host: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return false;
  }
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host === "::1" || host === "0.0.0.0") return true;
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (!ip) return host.includes(":") && /^(f[cd]|fe80:)/.test(host); // IPv6 unique local and link-local
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

/** Whether `url` names this device itself: `localhost`, a loopback address, `0.0.0.0`. */
function isLoopback(url: string) {
  try {
    const name = new URL(url).hostname.replace(/^\[|\]$/g, "");
    return name === "localhost" || name.endsWith(".localhost") || name === "0.0.0.0" || name === "::1" || /^127\./.test(name);
  } catch {
    return false;
  }
}

/** `url` as this device reaches it: a mirrored host's `localhost` page is at the host's address (`Host.address`). */
export function pageUrl(host: Pick<Host, "address">, url: string) {
  if (!host.address || !isLoopback(url)) return url;
  const parsed = new URL(url);
  parsed.hostname = host.address.includes(":") ? `[${host.address}]` : host.address;
  return parsed.toString();
}

/** Whether `url` is the session's machine's own page, which this device, a mirror without the host's address, cannot reach. */
export const unreachable = (host: Pick<Host, "connection" | "address">, url: string) => !!host.connection && !host.address && isLoopback(url);

export const nameOf = (path: string) => path.split("/").filter(Boolean).pop() ?? path;
export const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";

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

/** Shows `path`, a file or folder of `host`'s machine, in the system's file manager there (Finder, Explorer, the desktop's); a mirror's path is copied, as `openExternally` does. */
export async function revealExternally(host: Host, path: string) {
  if (host.connection) {
    await Clipboard.writeText(path);
    return notify(`${nameOf(path)} is on ${host.name} · Path copied`);
  }
  const [command, args] = opener(path, true);
  try {
    const { code, stderr } = await run(command, args, { cwd: host.home, timeoutMs: 10_000 });
    if (code !== 0 && platform.os !== "windows") throw new Error(stderr);
  } catch {
    notify(`Couldn't show ${nameOf(path)}`, { tone: "error" });
  }
}

/** Opens `url` in the system's browser (or mail app), or says why it could not. */
export async function openInBrowser(url: string) {
  if (!opensOutside(url)) return notify(`Koi doesn't open ${url.split(":")[0]} links`, { tone: "error" });
  const { opened } = await openUrl(url).catch(() => ({ opened: false }));
  if (!opened) notify(`No app opens ${url}`, { tone: "error" });
}

/** Opens `path`, a file of `host`'s machine, in its default app there; a mirror's is elsewhere: its path is copied, and where it is said. */
export async function openExternally(host: Host, path: string) {
  if (host.connection) {
    await Clipboard.writeText(path);
    return notify(`${nameOf(path)} is on ${host.name} · Path copied`);
  }
  await openFile(path, host.home);
}

/**
 * Follows `url`, a link pressed in a reply in `workspace` on `host` (or in a file of it in `folder`, which a relative
 * link starts from instead of the workspace): a file of the workspace's machine or a dev server's page in a panel
 * beside the conversation, another page or a mail link in its app.
 */
export async function followLink(host: Host, workspace: string, url: string, folder?: string) {
  const target = linkTarget(url, folder ?? workspace, host.home);
  if (target.kind === "anchor") return;
  if (target.kind === "file") return openPanelIn(host, workspace, { kind: "file", path: target.path, line: target.line });
  if (isLocalPage(url)) {
    const page = pageUrl(host, url);
    // The page again shows its panel, rather than another.
    const open = Object.values(panelsIn(host, workspace).panels).find((panel) => panel.kind === "browser" && panel.url === page);
    return openPanelIn(host, workspace, open ?? { kind: "browser", url: page, id: newPanelId() });
  }
  await openInBrowser(url);
}
