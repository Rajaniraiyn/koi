// Commands as an SSH machine runs them, whatever the user's login shell there (sh, bash, zsh, fish, nu): ssh hands the
// command line to that shell, so only a POSIX `sh` invocation and base64 cross it, and the script itself is decoded and
// run by `sh`. Each script starts with the user's login PATH (probed once per link: claude and codex are often only on
// it, under ~/.local/bin, nvm or mise), then its environment and folder.

/** `text` as one word of a POSIX shell, as is. */
export const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/** What a script runs with: the PATH to export, variables to set, and the folder to start in. */
export type ScriptContext = { path?: string; env?: Record<string, string>; cwd?: string };

/** `command` (any POSIX shell text) preceded by its PATH, environment and folder (failing at once without it). */
export function script(command: string, { path, env = {}, cwd }: ScriptContext = {}): string {
  const invalid = Object.keys(env).find((name) => !/^[A-Za-z_]\w*$/.test(name));
  if (invalid !== undefined) throw new Error(`Not an environment variable's name: ${invalid}`);
  return [
    ...(path ? [`PATH=${quote(path)}; export PATH`] : []),
    ...Object.entries(env).map(([name, value]) => `${name}=${quote(value)}; export ${name}`),
    ...(cwd ? [`cd ${quote(cwd)} || exit 1`] : []),
    command,
  ].join("\n");
}

/** The remote command line that runs `text` with `sh`, whatever the login shell: only base64 and `sh -c '…'` cross it. */
export const encode = (text: string) => `sh -c 'eval "$(printf %s ${Buffer.from(text, "utf8").toString("base64")} | base64 -d)"'`;

/**
 * `command` tied to its SSH channel: it ends when the channel closes. A remote command without a terminal outlives a
 * killed ssh client (sshd sends it no hangup); this runs it in the background, in a process group of its own, with no
 * input, and ends that group once the channel's input reaches its end (the local ssh is gone, or the link closed). The
 * caller keeps the input open and writes nothing to it. A command that reads its input (Codex's app-server, Claude's
 * stream-json) needs no tie: it ends on the input's end itself.
 */
export function tiedToChannel(command: string): string {
  return [
    "exec 3<&0",
    "set -m 2>/dev/null",
    `(\n${command}\n) </dev/null &`,
    "koi_command=$!",
    "{ while read -r _; do :; done; kill -TERM -$koi_command 2>/dev/null || kill -TERM $koi_command; } <&3 >/dev/null 2>&1 &",
    "koi_watch=$!",
    "wait $koi_command; koi_status=$?",
    "kill $koi_watch 2>/dev/null",
    "exit $koi_status",
  ].join("\n");
}

/**
 * Prints the user's login PATH: their login shell's environment (`env`, so a fish or nu PATH list arrives joined by
 * `:`), its PATH line only (a login shell may print a greeting).
 */
export const loginPathScript = `"\${SHELL:-sh}" -lc env </dev/null 2>/dev/null | sed -n 's/^PATH=//p' | head -n 1`;

/** Splits text whose records end in NUL into lines and back: lets `-z` output (`git ls-files -z`) cross as lines. */
export const nulAsLines = "tr '\\0\\n' '\\n\\0'";

/** One record of `nulAsLines` output, its newlines restored. */
export const fromNulLine = (line: string) => line.replaceAll("\0", "\n");
