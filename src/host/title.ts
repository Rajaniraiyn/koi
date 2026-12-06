export const titleLength = 60;

/** A prompt's first line as plain text: Markdown marks dropped (words with `_` or `*` inside stay as typed). */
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

/** A first prompt as a title: `plainLine`, cut at a word within `titleLength` with "…". */
export function titleOf(prompt: string) {
  const line = plainLine(prompt);
  if (line.length <= titleLength) return line;
  const room = line.slice(0, titleLength - 1);
  const word = room.lastIndexOf(" ");
  return `${(word > 0 ? room.slice(0, word) : room).trimEnd()}…`;
}
