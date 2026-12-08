// A workspace's repository identity: the host/owner/name of its Git remote, without credentials or transport, so the same
// repository is recognized on another machine whatever its checkout path, clone protocol or login.
import { joinCommand } from "../../harness/sandbox";
import type { System } from "../system";

/** `host/path` of a clone URL, lower-cased and without credentials, port, `.git` or trailing slash; none for a filesystem remote. */
export function repositoryKey(url: string): string | undefined {
  const text = url.trim();
  if (!text || text.startsWith("/") || text.startsWith(".") || text.startsWith("~") || /^[a-z]:[\\/]/i.test(text) || /^file:/i.test(text)) return undefined;
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(text);
  const parsed = scp ? { host: scp[1], path: scp[2] } : URL.canParse(text) ? (({ hostname, pathname }) => ({ host: hostname, path: pathname }))(new URL(text)) : undefined;
  if (!parsed?.host) return undefined;
  const path = parsed.path.replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.git$/i, "");
  return path ? `${parsed.host.toLowerCase()}/${path.toLowerCase()}` : undefined;
}

/** Which remote names say most about the repository: the one pull requests go to, then the one the fork came from, then the first. */
const preferred = ["upstream", "origin"];

/** The identity of the repository `remotes` (name to URL) belong to. */
export function identityOf(remotes: ReadonlyMap<string, string>): string | undefined {
  const names = [...remotes.keys()].sort((a, b) => (preferred.indexOf(a) + 1 || preferred.length + 1) - (preferred.indexOf(b) + 1 || preferred.length + 1));
  for (const name of names) {
    const key = repositoryKey(remotes.get(name) ?? "");
    if (key) return key;
  }
}

/** `workspace`'s repository identity on this machine, from its Git configuration; none when it has no usable remote or is no repository. */
export async function workspaceIdentity({ sandbox, home }: Pick<System, "sandbox" | "home">, workspace: string): Promise<string | undefined> {
  try {
    const { exitCode, stdout } = await sandbox.run({
      command: joinCommand(["git", "-C", workspace, "config", "--get-regexp", String.raw`^remote\..*\.url$`]), workingDirectory: home, maxOutputLength: 64 * 1024,
    });
    if (exitCode !== 0) return undefined;
    const remotes = new Map<string, string>();
    for (const line of stdout.split("\n")) {
      const match = /^remote\.(.+)\.url\s+(.+)$/.exec(line.trim());
      if (match) remotes.set(match[1], match[2]);
    }
    return identityOf(remotes);
  } catch {
    return undefined;
  }
}

/** Where a source workspace lands among a machine's `workspaces`: its unique match by identity, or why it needs an explicit choice. */
export function matchWorkspace(identity: string | undefined, workspaces: readonly { path: string; identity?: string }[]): { path: string } | { error: "none" | "several"; candidates: string[] } {
  const matches = identity ? workspaces.filter((workspace) => workspace.identity === identity) : [];
  if (matches.length === 1) return { path: matches[0].path };
  return { error: matches.length ? "several" : "none", candidates: (matches.length ? matches : workspaces).map((workspace) => workspace.path) };
}
