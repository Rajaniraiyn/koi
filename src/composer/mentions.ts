// The draft is plain text: a file mention is `@path` (`@"a path"` with spaces), a Claude subagent `@agent-name`, code between backticks.
// The composer shows them as chips and code.
import type { RichNodeJSON } from "nsh/base";
import { agentPrefix, mentionPattern } from "../harness/mentions";

/** A chip in the text: a file of the workspace (its path from there) or a Claude subagent (its name). */
export type Mention = { kind: "file" | "agent"; path: string };

const codePattern = /`([^`\n]+)`/g;

function mentionText({ kind, path }: Mention) {
  if (kind === "agent") return `@${agentPrefix}${path}`;
  return /\s/.test(path) ? `@"${path}"` : `@${path}`;
}

/** A paragraph per line, mentions as chips, code marked. */
export function docOf(text: string): RichNodeJSON {
  return { type: "doc", content: text.split("\n").map((line) => ({ type: "paragraph", content: lineContent(line) })) };
}

function lineContent(line: string): RichNodeJSON[] {
  const content: RichNodeJSON[] = [];
  let from = 0;
  for (const match of line.matchAll(mentionPattern)) {
    const at = (match.index ?? 0) + match[1].length;
    content.push(...codeContent(line.slice(from, at)));
    const token = match[2] ?? match[3];
    const mention: Mention = match[3]?.startsWith(agentPrefix) ? { kind: "agent", path: token.slice(agentPrefix.length) } : { kind: "file", path: token };
    content.push({ type: "mention", attrs: mention });
    from = at + match[0].length - match[1].length;
  }
  content.push(...codeContent(line.slice(from)));
  return content;
}

function codeContent(text: string): RichNodeJSON[] {
  const content: RichNodeJSON[] = [];
  let from = 0;
  for (const match of text.matchAll(codePattern)) {
    const at = match.index ?? 0;
    if (at > from) content.push({ type: "text", text: text.slice(from, at) });
    content.push({ type: "text", text: match[1], marks: [{ type: "code" }] });
    from = at + match[0].length;
  }
  if (from < text.length) content.push({ type: "text", text: text.slice(from) });
  return content;
}

export function textOf(doc: RichNodeJSON): string {
  return (doc.content ?? []).map((paragraph) => (paragraph.content ?? []).map(inlineText).join("")).join("\n");
}

function inlineText(node: RichNodeJSON): string {
  if (node.type === "mention") return mentionText({ kind: node.attrs?.kind === "agent" ? "agent" : "file", path: String(node.attrs?.path ?? "") });
  const text = node.text ?? "";
  return node.marks?.some((mark) => mark.type === "code") ? `\`${text}\`` : text;
}

/** Positions a document's content spans, as ProseMirror counts them: text its UTF-16 units, a chip one, a paragraph its content plus two. */
export function contentSize(doc: RichNodeJSON): number {
  return (doc.content ?? []).reduce((size, paragraph) => size + 2 + (paragraph.content ?? []).reduce((inline, node) => inline + (node.text?.length ?? 1), 0), 0);
}

/** Where `query`'s characters appear in `text` in order, ignoring case; word starts and runs score more. `undefined` when not all are there. */
export function fuzzyMatch(query: string, text: string): { score: number; indices: number[] } | undefined {
  const needle = query.toLowerCase();
  const haystack = text.toLowerCase();
  if (!needle) return { score: 0, indices: [] };
  const indices: number[] = [];
  let score = haystack.startsWith(needle) ? 100 : 0;
  let from = 0;
  for (const char of needle) {
    const at = haystack.indexOf(char, from);
    if (at < 0) return undefined;
    const startsWord = at === 0 || /[\s:/_.-]/.test(haystack[at - 1]);
    score += (startsWord ? 10 : 0) + (indices.at(-1) === at - 1 ? 5 : 0) - (at - from);
    indices.push(at);
    from = at + 1;
  }
  return { score, indices };
}
