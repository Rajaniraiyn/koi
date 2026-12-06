// Mentions in a prompt's text, as the composer writes them and Claude Code reads
// them: a file of the workspace `@path` (`@"a path"` when it has spaces), a
// Claude subagent `@agent-name`. A bare `@word` is someone's name, not a file:
// only a token with a `/` or a `.` (or quotes) is a file. Codex's own composer
// mentions a file by its path alone, which `codexMentions` writes.

export const agentPrefix = "agent-";
/** `@path`, `@"a path"` or `@agent-name`, after the line's start or a space, before a space or the line's end: what precedes it, the quoted path, the bare token. */
export const mentionPattern = /(^|\s)@(?:"([^"\n]+)"|(agent-[\w.:-]+|[^\s"@`]*[./][^\s"@`]*))(?=\s|$)/g;

/** `text` with its file mentions as Codex's composer inserts them: the path alone, quoted when it has spaces. */
export function codexMentions(text: string): string {
  return text.replace(mentionPattern, (whole, before: string, quoted?: string, bare?: string) => {
    if (bare?.startsWith(agentPrefix)) return whole;
    const path = quoted ?? bare ?? "";
    return before + (/\s/.test(path) ? `"${path}"` : path);
  });
}
