
export const agentPrefix = "agent-";
// `@path`, `@"a path"` or `@agent-name`. A bare `@word` is a name: only a token with `/` or `.` (or quotes) is a file.
export const mentionPattern = /(^|\s)@(?:"([^"\n]+)"|(agent-[\w.:-]+|[^\s"@`]*[./][^\s"@`]*))(?=\s|$)/g;

/** `text` with file mentions as Codex writes them: the path alone, quoted when it has spaces. */
export function codexMentions(text: string): string {
  return text.replace(mentionPattern, (whole, before: string, quoted?: string, bare?: string) => {
    if (bare?.startsWith(agentPrefix)) return whole;
    const path = quoted ?? bare ?? "";
    return before + (/\s/.test(path) ? `"${path}"` : path);
  });
}
