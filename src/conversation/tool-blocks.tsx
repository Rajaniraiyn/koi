// Building blocks of a tool call's detail views and hover cards.
import { Scroll, signal, token, Text, View } from "nsh";
import { DiffView, TextView } from "nsh/base";
import { type } from "../ui/type";
import { display } from "../theme/preferences";
import type { ToolPart } from "../host/messages";
import { changesOf, Counts, type FileChange, quoteControl, sideLines } from "./file-changes";
import { ToolScope, workspaceIn } from "./scope";
import { replyImage } from "./reply-image";

const frame = "overflow-hidden rounded-(--radius) border-(length:--hairline) border-border bg-card";

/** A command's output: one code block, its lines as text on the block's own inset, scrolling inside it past a height
 * and sideways (or wrapping, by Appearance) rather than widening the row. */
function Output(props: { text: string }) {
  const code = () => (
    <View selectable class={display().wrapLines ? "" : "self-start"}>
      <Text accessibilityLabel="Command output" class={`${type.code} font-mono text-foreground`}>{props.text.trimEnd()}</Text>
    </View>
  );
  return (
    <Scroll class={`min-h-0 max-h-60 shrink ${frame}`} contentClass="px-2.5 py-2" testID="command-output-scroll" bounces={false} scrollsToTop={false}>
      <If when={display().wrapLines} else={<Scroll horizontal class="shrink-0">{code()}</Scroll>}>{code()}</If>
    </Scroll>
  );
}
export const shell = (text: string) => <Output text={text} />;

const count = (text?: string) => (text ? text.trimEnd().split("\n").length : 0);
/** Before the view lays its rows out: every line it was given in 20-point rows, which errs tall. */
const estimate = (change: FileChange) => Math.max(1, count(change.patch) + count(change.oldValue) + count(change.newValue)) * 20;
/** A change as tall as its rows (the hunks with their context, wrapped or not, at the reader's text size), up to a
 * height past which it scrolls inside. The view reports its rows' height (`onScroll`'s `contentSize`) once laid out
 * and again as it changes. */
export function Diff(props: FileChange) {
  const rows = signal<number>();
  // Its lines quote into the composer of the conversation it is in (none in a lone preview).
  const scope = ToolScope();
  return (
    <DiffView
      oldValue={props.oldValue}
      newValue={props.newValue}
      patch={props.patch}
      language={props.path}
      layout="unified"
      softWrap={display().wrapLines}
      fontSize={token("text-code")}
      onScroll={({ contentSize }) => rows.set(contentSize.height)}
      renderAddAnnotation={scope && quoteControl(() => ({ host: scope.host, workspace: workspaceIn(scope) ?? "", session: scope.session }), (side) => sideLines(props, side))}
      class={frame}
      style={{ height: Math.min(320, (rows() ?? estimate(props)) + 2) }}
    />
  );
}

export const diffs = (part: ToolPart) => {
  const changes = changesOf(part).filter((change) => change.path);
  return changes.length ? <Each of={changes}>{(change) => <Diff {...change()} />}</Each> : undefined;
};

export const command = (text: string, label = "Command", clamp = "") => (
  <View selectable class={`${frame} px-2.5 py-2`}>
    <Text accessibilityLabel={label} class={`${type.code} font-mono text-foreground ${clamp}`}>{text}</Text>
  </View>
);
export const lines = (items: string[]) => {
  const text = items.join("\n");
  return text.trim() ? <Text class="text-sm text-foreground/80">{text}</Text> : undefined;
};
const prose = { root: "text-sm text-foreground/80", code: "rounded-sm bg-muted px-1 font-mono text-xs", codeBlock: "overflow-hidden rounded-lg border-(length:--hairline) border-border bg-card", codeBlockCode: "font-mono text-(length:--text-code)", image: replyImage };
/** `plain`: the text is a tool's own, often lines rather than Markdown paragraphs, so its line breaks are kept. */
export const words = (markdown: string, plain = false) => <TextView selectable markdown={markdown} options={{ preserveLineBreaks: plain }} classes={prose} />;
export const data = (value: unknown) => command(typeof value === "string" ? value : JSON.stringify(value, null, 2));
export const fields = (entries: [string, unknown][]) => command(entries.map(([name, value]) => `${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`).join("\n"));
export const files = (paths: string[]) => (paths.length ? <Text class="font-mono text-xs text-foreground/80">{paths.join("\n")}</Text> : undefined);

type Hit = { title: string; url: string };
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
export const record = (value: unknown) => (typeof value === "object" && value !== null && !Array.isArray(value) ? Object.entries(value) : null);
/** Pages in search results, in Claude Code's nested shape or Codex's flat one with a `url`. */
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

/** A command's output and how it ended, from either agent's result. */
export function ran(out: Extract<ToolPart, { type: "tool-bash"; state: "output-available" }>["output"] | string | null | undefined) {
  if (typeof out === "string") return { text: out, status: undefined };
  if (!out || typeof out !== "object") return { text: "", status: undefined };
  const exit = out.exitCode ? `Exit ${out.exitCode}` : undefined;
  if ("output" in out) return { text: out.output ?? "", status: exit ?? (out.status === "failed" ? "Failed" : undefined) };
  return { text: [out.stdout, out.stderr].filter(Boolean).join("\n"), status: exit ?? (out.interrupted ? "Interrupted" : undefined) };
}

/** A dynamic tool's text content as words (images left out), else its data as code. */
export function returned(output: unknown) {
  if (output === undefined || output === null || output === "") return undefined;
  if (typeof output === "string") return output.trim() ? words(output, true) : undefined;
  const blocks = Array.isArray(output) ? output.map((block) => new Map(record(block) ?? [])) : [];
  const text = blocks.flatMap((block) => (block.get("type") === "text" && typeof block.get("text") === "string" ? [String(block.get("text"))] : []));
  if (text.length) return words(text.join("\n\n"), true);
  return data(output);
}
/** `mcp__<server>__<tool>` as `server: tool`; other names unchanged. */
export const toolTitle = (name: string) => {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [];
  return server ? `${server}: ${tool}` : name;
};

export const fileCard = (path: string, counts?: { added: number; removed: number }) => (
  <View class="gap-1">
    <Text class="font-mono text-xs text-popover-foreground">{path}</Text>
    <If when={counts}>{(counts) => <Counts {...counts()} />}</If>
  </View>
);
export const commandCard = (text: string) => (
  <View selectable>
    <Text class="font-mono text-xs text-popover-foreground">{text}</Text>
  </View>
);

