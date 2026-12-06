// The SSH destinations the user named: the `Host` aliases of ~/.ssh/config and the files it includes, which the Add
// machine dialog offers. Patterns (`*`, `?`, negations) name no one machine and are left out.
import { readdir, readFile } from "fs/promises";
import { homedir } from "os";

/** A line of an ssh config that names destinations or brings in other files, in file order. */
export type ConfigLine = { hosts: string[] } | { include: string[] };

/** The `Host` and `Include` lines of an ssh config's text (keywords in any case, `=` or spaces before the values, quoted values, comments). */
export function parseSshConfig(text: string): ConfigLine[] {
  const lines: ConfigLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(\w+)\s*(?:=\s*|\s+)(.*)$/.exec(line);
    if (!match) continue;
    const [, keyword, rest] = match;
    const values = words(rest);
    if (/^host$/i.test(keyword)) lines.push({ hosts: values });
    else if (/^include$/i.test(keyword)) lines.push({ include: values });
  }
  return lines;
}

/** Whether a `Host` value names one destination, rather than a pattern of them. */
export const isAlias = (host: string) => !/[*?!]/.test(host);

/** The `Host` aliases of ~/.ssh/config and what it includes (as ssh reads them, 16 deep at most), each once, in file order. */
export async function sshTargets(): Promise<string[]> {
  const folder = `${homedir()}/.ssh`;
  const targets = new Set<string>();
  const read = new Set<string>();
  async function readConfig(file: string, depth: number) {
    if (depth > 16 || read.has(file)) return;
    read.add(file);
    const text = await readFile(file, "utf8").catch(() => "");
    for (const line of parseSshConfig(text)) {
      if ("hosts" in line) for (const host of line.hosts.filter(isAlias)) targets.add(host);
      else for (const pattern of line.include) for (const included of await expand(pattern, folder)) await readConfig(included, depth + 1);
    }
  }
  await readConfig(`${folder}/config`, 0);
  return [...targets];
}

/** A config line's values: split at spaces, double quotes keeping spaces in one, comments ending it. */
function words(text: string): string[] {
  const found: string[] = [];
  for (const [, quoted, bare] of text.matchAll(/"([^"]*)"|([^\s"]+)/g)) {
    if (bare?.startsWith("#")) break;
    found.push(quoted ?? bare);
  }
  return found;
}

/** The files an `Include` pattern names: `~` the home folder, a relative one from ~/.ssh, globs (`*`, `?`) matched in order. */
async function expand(pattern: string, folder: string): Promise<string[]> {
  const path = pattern.startsWith("~/") ? `${homedir()}${pattern.slice(1)}` : pattern.startsWith("/") ? pattern : `${folder}/${pattern}`;
  let matches = ["/"];
  for (const part of path.split("/").filter(Boolean)) {
    if (!/[*?]/.test(part)) {
      matches = matches.map((base) => `${base}${part}/`);
      continue;
    }
    const glob = new RegExp(`^${part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*").replaceAll("?", ".")}$`);
    const next: string[] = [];
    for (const base of matches) {
      const names = await readdir(base).catch(() => []);
      for (const name of names.filter((name) => glob.test(name) && !name.startsWith(".")).sort()) next.push(`${base}${name}/`);
    }
    matches = next;
  }
  return matches.map((match) => match.slice(0, -1));
}
