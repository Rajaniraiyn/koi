// The pieces a tool call's detail is made of: a command's output in a terminal,
// edits in a diff view, Markdown for what a page or an agent said, code for
// data with no view of its own, and the cards resting on a row shows.
import { token, Text, View } from "nsh";
import { DiffView, Terminal, type TerminalRef, TextView } from "nsh/base";
import { display } from "../settings/preferences";
import type { ToolPart } from "../host/messages";
import { changesOf, Counts, type FileChange } from "./file-changes";

/** A height that fits `lines` lines of code (of `line` points each), up to `most`. */
const fit = (lines: number, line: number, most: number, pad = 16) => Math.min(most, Math.max(1, lines) * line + pad);
const frame = "overflow-hidden rounded-(--radius) border border-border bg-card";
/** A command's output. Written again whenever its width in cells changes, so long lines wrap to the width it has (a phone's, a resized window's), never to the one it was made at. */
function Output(props: { text: string }) {
  let view: TerminalRef | undefined;
  const text = () => props.text.trimEnd().replace(/\r?\n/g, "\r\n");
  return (
    <Terminal
      ref={(ref) => (view = ref)}
      onResize={() => {
        view?.reset();
        view?.write(text());
      }}
      accessibilityLabel="Command output"
      fontSize={token("text-code")}
      cursorClass="opacity-0"
      class={`${frame} px-2`}
      style={{ height: fit(props.text.trimEnd().split("\n").length, 18, 240) }}
    />
  );
}
export const shell = (text: string) => <Output text={text} />;

const count = (text?: string) => (text ? text.trimEnd().split("\n").length : 0);
const diffLines = (change: FileChange) => count(change.patch) + count(change.oldValue) + count(change.newValue);
export const Diff = (props: FileChange & { class?: string }) => (
  <DiffView oldValue={props.oldValue} newValue={props.newValue} patch={props.patch} language={props.path} layout="unified" softWrap={display().wrapLines} fontSize={token("text-code")} class={props.class ?? frame} style={props.class ? undefined : { height: fit(diffLines(props), 20, 320, 2) }} />
);

export const diffs = (part: ToolPart) => <Each of={changesOf(part)}>{(change) => <Diff {...change()} />}</Each>;

/** A command in full, wrapped in the code font. */
export const command = (text: string) => (
  <View selectable class={`${frame} px-2.5 py-2`}>
    <Text accessibilityLabel="Command" class="font-mono text-xs text-foreground">{text}</Text>
  </View>
);
export const lines = (items: string[]) => <Text class="text-sm text-foreground/80">{items.join("\n")}</Text>;
/** Words a tool returned (a fetched page's answer, an agent's report), as Markdown, quieter than the agent's own. */
const prose = { root: "text-sm text-foreground/80", code: "rounded-sm bg-muted px-1 font-mono text-xs", codeBlock: "overflow-hidden rounded-lg border border-border bg-card", codeBlockCode: "font-mono text-(length:--text-code)" };
export const words = (markdown: string) => <TextView selectable markdown={markdown} classes={prose} />;
/** Data with no view of its own (an MCP tool's structured result), as code. */
export const data = (value: unknown) => command(typeof value === "string" ? value : JSON.stringify(value, null, 2));
/** A tool's arguments, one `name: value` a line (a nested value as compact JSON). */
export const fields = (entries: [string, unknown][]) => command(entries.map(([name, value]) => `${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`).join("\n"));
/** Paths a search found. */
export const files = (paths: string[]) => (paths.length ? <Text class="font-mono text-xs text-foreground/80">{paths.join("\n")}</Text> : undefined);

/** Pages a web search found. */
export type Hit = { title: string; url: string };
export const hits = (found: Hit[]) =>
  found.length ? (
    <View class="gap-1">
      <Each of={found} key="index">
        {(hit) => (
          <View class="gap-0.5">
            <Text class="line-clamp-1 text-sm text-foreground/80">{hit().title}</Text>
            <Text class="line-clamp-1 text-xs text-muted-foreground">{hit().url}</Text>
          </View>
        )}
      </Each>
    </View>
  ) : undefined;
/** A JSON value's object, if it is one. */
export const record = (value: unknown) => (typeof value === "object" && value !== null && !Array.isArray(value) ? Object.entries(value) : null);
/** The pages in a search's results: Claude Code's (the hits of each search), or Codex's (opaque, each with a `url`). */
export function hitsOf(results: unknown[]): Hit[] {
  return results.flatMap((result): Hit[] => {
    const fields = new Map(record(result) ?? []);
    const content = fields.get("content");
    if (Array.isArray(content)) return hitsOf(content);
    const url = fields.get("url");
    const title = fields.get("title");
    return typeof url === "string" ? [{ url, title: typeof title === "string" && title ? title : url }] : [];
  });
}

/** A command's output and how it ended, from either agent's result: an exit code other than 0 ("Exit 2"), or a failure with none. */
export function ran(out: Extract<ToolPart, { type: "tool-bash"; state: "output-available" }>["output"]) {
  const exit = out.exitCode ? `Exit ${out.exitCode}` : undefined;
  if ("output" in out) return { text: out.output ?? "", status: exit ?? (out.status === "failed" ? "Failed" : undefined) };
  return { text: [out.stdout, out.stderr].filter(Boolean).join("\n"), status: exit ?? (out.interrupted ? "Interrupted" : undefined) };
}

/** What an MCP (or other dynamic) tool returned: its text content as words (its images left out), else its data as code. */
export function returned(output: unknown) {
  if (output === undefined || output === null || output === "") return undefined;
  if (typeof output === "string") return words(output);
  const blocks = Array.isArray(output) ? output.map((block) => new Map(record(block) ?? [])) : [];
  const text = blocks.flatMap((block) => (block.get("type") === "text" && typeof block.get("text") === "string" ? [String(block.get("text"))] : []));
  if (text.length) return words(text.join("\n\n"));
  return data(output);
}
/** An MCP tool as `server: tool` (Claude Code's and Koi's `mcp__<server>__<tool>`); another dynamic tool by its name. */
export const toolTitle = (name: string) => {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [];
  return server ? `${server}: ${tool}` : name;
};

/** What resting on a file's row shows: its full path, and what the call changed in it. */
export const fileCard = (path: string, counts?: { added: number; removed: number }) => (
  <View selectable class="gap-1">
    <Text class="font-mono text-xs text-popover-foreground">{path}</Text>
    <If when={counts}>{(counts) => <Counts {...counts()} />}</If>
  </View>
);
/** What resting on a command's row shows: the command in full, wrapped (its row cuts it to a line). */
export const commandCard = (text: string) => (
  <View selectable>
    <Text class="font-mono text-xs text-popover-foreground">{text}</Text>
  </View>
);

