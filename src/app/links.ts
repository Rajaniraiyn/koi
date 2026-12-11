// Links in an agent's reply. Files resolve against the session's workspace on the agent's machine
// and open in a file panel; web pages (a dev server's too) open in Koi's browser panel or the system's browser, as
// Settings' "Open web links in" says, and Mod+Shift-click (`inverts`) opens one in the other; mail and every other
// scheme open in their app. `openExternally` opens a file in the system's default app and `revealExternally` shows it in the file
// manager, through nsh's file requests (`koi-files`); runnable files are shown in their folder instead, and a mirror's
// file is not here, so its path is copied.
import { Clipboard, keymap, type Modifiers, openUrl } from "nsh";
import type { Host } from "../host";
import { newPanelId, openInShown, shownPanels } from "../panels";
import { notify } from "../ui/toast";
import { isAbsolute, nameOf, normalize } from "../lib/path";
import { LocalFiles } from "../native/files";
import { targetFrom, targetOfLink } from "../lib/session-link";
import { openRequested } from "./intent";
import { cells } from "../lib/traits";
import { type WebLinks, webLinks } from "../theme/preferences";

/** A press on a link, with the modifier keys held as it began (none from the keyboard): what the views that show links
 * report (`followLink`). */
export type OnLink = (url: string, modifiers?: Modifiers) => void;

type LinkTarget = { kind: "url"; url: string } | { kind: "file"; path: string; line?: number } | { kind: "anchor" };

/** The schemes that open in another app (`nsh.json`'s `openUrl`). */
const schemes = ["http:", "https:", "mailto:"];

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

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
  else if (!isAbsolute(path)) path = `${workspace}/${path}`;
  return { kind: "file", path: normalize(path), line };
}

const opensOutside = (url: string) => schemes.some((scheme) => url.toLowerCase().startsWith(scheme));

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

/** Whether nsh's `mod` is Command here (Apple platforms, a browser on one) rather than Control, read from its own label. */
const commandIsMod = () => keymap.label("mod+a").includes("⌘");

/** Whether a press with `modifiers` held opens a web link where the setting does not: Cmd+Shift-click on Apple
 * platforms, Ctrl+Shift-click elsewhere. Not Mod-click alone, which a browser and VS Code's terminal already give a
 * meaning (a background tab, follow the link) a reader may press out of habit; with Shift it is a deliberate "the
 * other place". A keyboard's or an assistive technology's press holds none, so it follows the setting. */
export const inverts = (modifiers?: Modifiers, command = commandIsMod()) => !!modifiers?.shift && (command ? modifiers.platform : modifiers.control);

/** The inverting press as a hint writes it: "⇧⌘-click" on Apple platforms, "Ctrl+Shift+click" elsewhere. */
export function invertingPress() {
  const keys = keymap.label("mod+shift+a").slice(0, -1);
  return keys.endsWith("+") ? `${keys}click` : `${keys}-click`;
}

/** Whether `url` opens in Koi's browser panel rather than the system's app, under the `setting`, the other way for
 * an inverting press (`inverts`). Only a web page can: mail and other schemes always go to their app, and a terminal's
 * cells have no panel to show a page in. */
export function opensInKoi(url: string, setting: WebLinks, invert = false) {
  if (cells || !/^https?:/i.test(url)) return false;
  return (setting === "koi") !== invert;
}

/** Files the system would run rather than show: opened, they would act. Shown in their folder instead. */
const runs = /\.(app|command|tool|sh|bash|zsh|fish|desktop|appimage|run|bin|exe|msi|bat|cmd|com|ps1|vbs|js|jse|wsf|lnk|scpt|jar|py|pl|rb)$/i;

/** Opens the file at `path` on this machine (a runnable one, or one with no extension, shown in its folder), or says
 * why it could not. */
async function openFile(path: string) {
  const name = nameOf(path);
  const reveal = !/\.[^./]+$/.test(name) || runs.test(name);
  await (reveal ? LocalFiles.reveal(path) : LocalFiles.open(path)).catch(() => notify(`Couldn't open ${name}`, { tone: "error" }));
}

/** Shows `path`, a file or folder of `host`'s machine, in the system's file manager there (Finder, Explorer, the desktop's); a mirror's path is copied, as `openExternally` does. */
export async function revealExternally(host: Host, path: string) {
  if (host.connection) {
    await Clipboard.writeText(path);
    return notify(`${nameOf(path)} is on ${host.name} · Path copied`);
  }
  await LocalFiles.reveal(path).catch(() => notify(`Couldn't show ${nameOf(path)}`, { tone: "error" }));
}

/** Opens `url` in the system's browser (or mail app), or says why it could not. */
async function openInBrowser(url: string) {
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
  await openFile(path);
}

/** Opens the session a `koi://session` link names, in the app (never the OS), as the viewing `host` means its machine. */
function openKoiLink(host: Host, url: string) {
  const target = targetOfLink(url);
  if (!target) return notify("That Koi link doesn't name a session", { tone: "error" });
  openRequested(targetFrom(target, host));
}

/** Follows `url`, pressed in a reply in `workspace` on `host` (so in the conversation shown: it opens in its panels)
 * with `modifiers` held; relative links start from `folder` when given (a link in a file). */
export async function followLink(host: Host, workspace: string, url: string, options: { folder?: string; modifiers?: Modifiers } = {}) {
  if (url.toLowerCase().startsWith("koi:")) return openKoiLink(host, url);
  const target = linkTarget(url, options.folder ?? workspace, host.home);
  if (target.kind === "anchor") return;
  if (target.kind === "file") return openInShown({ kind: "file", path: target.path, line: target.line });
  // A mirror reaches its host's own pages at the host's address, in either browser.
  const page = pageUrl(host, url);
  if (opensInKoi(url, webLinks(), inverts(options.modifiers))) {
    // Reuse the page's panel if it has one.
    const open = Object.values(shownPanels()).find((panel) => panel.kind === "browser" && panel.url === page);
    return openInShown(open ?? { kind: "browser", url: page, id: newPanelId() });
  }
  await openInBrowser(page);
}
