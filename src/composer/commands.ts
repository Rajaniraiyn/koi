// Commands in the draft: a `/name` the agent offers, starting the text or after whitespace, reads in the mentions'
// colors, and while the caret waits after one that takes arguments its hint (`[focus]`) shows there, quieter than text.
// The draft stays plain text: the marks are decorations over it, the hint a layer over the editor (nsh 0.9's widget
// decorations draw an empty view, no text), both found again after each change.
import type { RichDecoration, RichNodeJSON } from "nsh/base";
import type { SlashCommand } from "../host";

/** Where a command of the text is, as ProseMirror counts (`to` past its last character). */
export type CommandSpan = { from: number; to: number; command: SlashCommand };

/** Stands for a chip or code in a line: neither starts nor ends a command. */
const opaque = "\uFFFC";
const commandPattern = /(^|\s)\/([^\s\uFFFC]+)(?=\s|$)/g;

/** The `/` commands of `doc` the agent offers (`commands` by name), and the hint to show at `at` for the caret at `caret`. */
export function commandsIn(doc: RichNodeJSON, commands: ReadonlyMap<string, SlashCommand>, caret?: number) {
  const spans: CommandSpan[] = [];
  let hint: { at: number; text: string } | undefined;
  let start = 0;
  for (const paragraph of doc.content ?? []) {
    const content = paragraph.content ?? [];
    const line = content.map((node) => (node.type !== "text" ? opaque : node.marks?.some((mark) => mark.type === "code") ? opaque.repeat(node.text?.length ?? 0) : node.text ?? "")).join("");
    const first = start + 1;
    for (const match of line.matchAll(commandPattern)) {
      const command = commands.get(match[2]);
      if (!command) continue;
      const from = first + (match.index ?? 0) + match[1].length;
      const to = from + 1 + match[2].length;
      spans.push({ from, to, command });
      // No argument yet: only spaces after it, and the caret among them.
      const rest = line.slice(to - first);
      const end = first + line.length;
      if (command.argumentHint && caret !== undefined && caret >= to && caret <= end && !rest.trim()) hint = { at: end, text: rest ? command.argumentHint : ` ${command.argumentHint}` };
    }
    start += line.length + 2;
  }
  return { spans, hint };
}

/** How the editor marks `commandsIn`'s spans: in a mention chip's colors. */
export const commandDecorations = (spans: CommandSpan[]) =>
  spans.map(({ from, to }): RichDecoration => ({ from, to, kind: "inline", attrs: { class: "rounded-xs bg-primary/15 text-primary" } }));

/** Whether `text` may hold a command: a `/` starting it or a word. */
export const mayHoldCommand = (text: string) => /(^|\s)\/\S/.test(text);
