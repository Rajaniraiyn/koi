// A session's title from its first prompt.

/** The longest title a first prompt gives a session. */
export const titleLength = 60;

/**
 * A prompt's first line as plain text: Markdown links and images as their text, code spans, emphasis and strikethrough
 * without their marks, a heading's, quote's or list item's marker dropped. Words with `_` or `*` inside stay as typed.
 */
export function plainLine(text: string) {
  return text
    .trim()
    .split("\n", 1)[0]
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<((?:https?|mailto):[^>\s]+)>/g, "$1")
    .replace(/(`+)(.+?)\1/g, "$2")
    .replace(/(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/(^|[\s(])([*_])(?=\S)(.+?)(?<=\S)\2(?=$|[\s).,:;!?])/g, "$1$3")
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, "")
    .trim();
}

/** A first prompt as a session's title: its first line as plain text (`plainLine`), cut at a word within `titleLength` characters, with "…". */
export function titleOf(prompt: string) {
  const line = plainLine(prompt);
  if (line.length <= titleLength) return line;
  const room = line.slice(0, titleLength - 1);
  const word = room.lastIndexOf(" ");
  return `${(word > 0 ? room.slice(0, word) : room).trimEnd()}…`;
}
