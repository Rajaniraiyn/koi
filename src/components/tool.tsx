// An agent's tool call with nsh's own elements: a command's output in a
// terminal (a failed command's too, its exit code a quiet status), edits in a
// diff view, a plan as a to-do list, what a page or an agent said as Markdown.
// Parts are typed by the adapters' `builtinTools`, and `look` must handle every
// one: a new tool fails `bun check` until it is drawn here. Other (dynamic,
// MCP) tools show their arguments and what they returned. A call's error is a
// short message, never its data.
// While a call waits for approval, Mod+Return allows it and Escape denies it,
// from anywhere in the window (the composer too); an open popover or dialog
// keeps its own Escape.
import type { DynamicToolUIPart, ToolUIPart } from "ai";
import { effect, keymap, signal, Text, untracked, View } from "nsh";
import { Button as Pressable, Collapsible, DiffView, Terminal, type TerminalRef, TextView, Toolbar } from "nsh/base";
import { Icon } from "nsh-icon";
import { Bot, ChevronDown, ChevronRight, Circle, CircleCheck, CircleDot, FilePen, FileSearch, FileText, Globe, ListTodo, MessageCircleQuestion, Plug, Terminal as TerminalIcon, Wrench } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import type { ApprovalDecision } from "../host";
import type { AgentTools } from "../host/messages";
import { Button, inDialogOrder } from "../ui/button";
import { focusRing } from "../ui/focus-ring";
import { Glyph } from "../ui/glyph";
import { iconSize, smallHeight } from "../ui/scale";

export type ToolPart = ToolUIPart<AgentTools> | DynamicToolUIPart;
/** A call's row: `status` says how a finished call ended where that is news (a command's exit code); `open`: shown open (a plan, a question). */
type Look = { icon: string; title: string; status?: string; detail?: JSX.Element; open?: boolean };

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
      cursorClass="opacity-0"
      class={`${frame} px-2`}
      style={{ height: fit(props.text.trimEnd().split("\n").length, 18, 240) }}
    />
  );
}
const terminal = (text: string) => <Output text={text} />;
/** A file change a tool made: before and after, or a patch. */
export type FileChange = { path: string; oldValue?: string; newValue?: string; patch?: string };
const count = (text?: string) => (text ? text.trimEnd().split("\n").length : 0);
const diffLines = (change: FileChange) => count(change.patch) + count(change.oldValue) + count(change.newValue);
export const Diff = (props: FileChange & { class?: string }) => (
  <DiffView oldValue={props.oldValue} newValue={props.newValue} patch={props.patch} language={props.path} layout="unified" softWrap class={props.class ?? frame} style={props.class ? undefined : { height: fit(diffLines(props), 20, 320, 2) }} />
);
/** The files a tool call changes, for its own view and its group's summary. */
export function changesOf(part: ToolPart): FileChange[] {
  switch (part.type) {
    case "tool-write":
      return [{ path: part.input?.file_path ?? "", oldValue: "", newValue: part.input?.content }];
    case "tool-edit":
      return [{ path: part.input?.file_path ?? "", oldValue: part.input?.old_string, newValue: part.input?.new_string }];
    case "tool-fileChange":
      return (part.input?.changes ?? []).map((change) => ({ path: change?.path ?? "", patch: `--- a/${change?.path}\n+++ b/${change?.path}\n${change?.diff ?? ""}` }));
    default:
      return [];
  }
}
const diffs = (part: ToolPart) => <Each of={changesOf(part)}>{(change) => <Diff {...change()} />}</Each>;
/** A command in full, wrapped in the code font. */
const command = (text: string) => (
  <View selectable class={`${frame} px-2.5 py-2`}>
    <Text accessibilityLabel="Command" class="font-mono text-xs text-foreground">{text}</Text>
  </View>
);
const lines = (items: string[]) => <Text class="text-sm text-foreground/80">{items.join("\n")}</Text>;
/** Words a tool returned (a fetched page's answer, an agent's report), as Markdown, quieter than the agent's own. */
const prose = { root: "text-sm text-foreground/80", code: "rounded-sm bg-muted px-1 font-mono text-xs", codeBlock: "overflow-hidden rounded-lg border border-border bg-card", codeBlockCode: "font-mono text-xs" };
const words = (markdown: string) => <TextView selectable markdown={markdown} classes={prose} />;
/** Data with no view of its own (an MCP tool's structured result), as code. */
const data = (value: unknown) => command(typeof value === "string" ? value : JSON.stringify(value, null, 2));
/** A tool's arguments, one `name: value` a line (a nested value as compact JSON). */
const fields = (entries: [string, unknown][]) => command(entries.map(([name, value]) => `${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`).join("\n"));
/** Paths a search found. */
const files = (paths: string[]) => (paths.length ? <Text class="font-mono text-xs text-foreground/80">{paths.join("\n")}</Text> : undefined);

/** A to-do list (Claude Code's TodoWrite, Codex's plan): each step with its state's mark, the current one in full. */
type Todo = { text: string; status: "pending" | "in_progress" | "completed" };
const marks = { pending: Circle, in_progress: CircleDot, completed: CircleCheck };
const todos = (items: Todo[]) => (
  <View accessibilityLabel="To-dos" class="gap-1">
    <Each of={items} key="index">
      {(todo) => (
        <View class="flex-row items-start gap-2">
          <Icon icon={marks[todo().status]} size={iconSize.small} class={todo().status === "in_progress" ? "text-foreground" : "text-muted-foreground"} />
          <Text class={`shrink text-sm ${todo().status === "completed" ? "text-muted-foreground line-through" : todo().status === "in_progress" ? "text-foreground" : "text-foreground/80"}`}>{todo().text}</Text>
        </View>
      )}
    </Each>
  </View>
);

/** Pages a web search found. */
type Hit = { title: string; url: string };
const hits = (found: Hit[]) =>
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
const record = (value: unknown) => (typeof value === "object" && value !== null && !Array.isArray(value) ? Object.entries(value) : null);
/** The pages in a search's results: Claude Code's (the hits of each search), or Codex's (opaque, each with a `url`). */
function hitsOf(results: unknown[]): Hit[] {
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
function ran(out: Extract<ToolPart, { type: "tool-bash"; state: "output-available" }>["output"]) {
  const exit = out.exitCode ? `Exit ${out.exitCode}` : undefined;
  if ("output" in out) return { text: out.output ?? "", status: exit ?? (out.status === "failed" ? "Failed" : undefined) };
  return { text: [out.stdout, out.stderr].filter(Boolean).join("\n"), status: exit ?? (out.interrupted ? "Interrupted" : undefined) };
}

/** What an MCP (or other dynamic) tool returned: its text content as words (its images left out), else its data as code. */
function returned(output: unknown) {
  if (output === undefined || output === null || output === "") return undefined;
  if (typeof output === "string") return words(output);
  const blocks = Array.isArray(output) ? output.map((block) => new Map(record(block) ?? [])) : [];
  const text = blocks.flatMap((block) => (block.get("type") === "text" && typeof block.get("text") === "string" ? [String(block.get("text"))] : []));
  if (text.length) return words(text.join("\n\n"));
  return data(output);
}
/** An MCP tool as `server: tool` (Claude Code's and Koi's `mcp__<server>__<tool>`); another dynamic tool by its name. */
const toolTitle = (name: string) => {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [];
  return server ? `${server}: ${tool}` : name;
};

function look(part: ToolPart): Look {
  switch (part.type) {
    case "tool-bash": {
      const title = part.input?.command ?? "";
      // Asking to run, the whole command, wrapped, so a long `rm` or `git push --force` is read before it is allowed.
      if (part.state === "approval-requested") return { icon: TerminalIcon, title, detail: command(title) };
      if (part.state !== "output-available") return { icon: TerminalIcon, title };
      // A command that exited non-zero still ran: its output, and its exit code as a quiet status.
      const { text, status } = ran(part.output);
      return { icon: TerminalIcon, title, status, detail: text.trim() ? terminal(text) : undefined };
    }
    case "tool-read":
      return { icon: FileText, title: `Read ${part.input?.file_path ?? ""}` };
    case "tool-write":
      return { icon: FilePen, title: `Write ${part.input?.file_path ?? ""}`, detail: diffs(part) };
    case "tool-edit":
      return { icon: FilePen, title: `Edit ${part.input?.file_path ?? ""}`, detail: diffs(part) };
    case "tool-grep": {
      const title = `Search “${part.input?.pattern ?? ""}”${part.input?.path ? ` in ${part.input.path}` : ""}`;
      if (part.state !== "output-available") return { icon: FileSearch, title };
      const out = part.output;
      if (!out.numFiles && !out.content) return { icon: FileSearch, title, status: "No matches" };
      return { icon: FileSearch, title, detail: out.content ? terminal(out.content) : files(out.filenames) };
    }
    case "tool-glob": {
      const title = `Find ${part.input?.pattern ?? ""}`;
      if (part.state !== "output-available") return { icon: FileSearch, title };
      return { icon: FileSearch, title, status: part.output.numFiles ? undefined : "No matches", detail: files(part.output.filenames) };
    }
    case "tool-webSearch": {
      const input = part.input;
      const action = input && "action" in input ? input.action : undefined;
      const page = action && "url" in action ? action.url : undefined;
      const title = input?.query ? `Search the web: ${input.query}` : page ? `Open ${page}` : "Search the web";
      if (part.state !== "output-available") return { icon: Globe, title };
      const found = hitsOf(part.output.results ?? []);
      // Claude Code's results also hold its words about them.
      const said = "action" in part.output ? [] : part.output.results.flatMap((result) => (typeof result === "string" ? [result] : []));
      return { icon: Globe, title, detail: found.length || said.length ? <View class="gap-2">{hits(found)}{said.length ? words(said.join("\n\n")) : undefined}</View> : undefined };
    }
    case "tool-WebFetch": {
      const title = `Fetch ${part.input?.url ?? ""}`;
      if (part.state !== "output-available") return { icon: Globe, title };
      const { code, codeText, result } = part.output;
      return { icon: Globe, title, status: code >= 400 ? `${code} ${codeText}` : undefined, detail: result ? words(result) : undefined };
    }
    case "tool-Agent": {
      const title = `Agent: ${part.input?.description ?? ""}`;
      if (part.state !== "output-available") return { icon: Bot, title };
      const out = part.output;
      if (out.status !== "completed") return { icon: Bot, title, status: "In the background" };
      const report = out.content.map((block) => block.text).join("\n\n");
      return { icon: Bot, title, detail: report ? words(report) : undefined };
    }
    case "tool-TodoWrite":
      return { icon: ListTodo, title: "Plan", open: true, detail: todos((part.input?.todos ?? []).map((todo) => ({ text: (todo?.status === "in_progress" && todo.activeForm) || (todo?.content ?? ""), status: todo?.status ?? "pending" }))) };
    case "tool-update_plan": {
      const steps = (part.input?.plan ?? []).map((step): Todo => ({ text: step?.step ?? "", status: step?.status === "inProgress" ? "in_progress" : (step?.status ?? "pending") }));
      const explanation = part.input?.explanation;
      return { icon: ListTodo, title: "Plan", open: true, detail: <View class="gap-2">{explanation ? words(explanation) : undefined}{todos(steps)}</View> };
    }
    case "tool-AskUserQuestion":
      return { icon: MessageCircleQuestion, title: part.input?.questions?.[0]?.question ?? "Question", open: true, detail: lines((part.input?.questions?.[0]?.options ?? []).map((option) => option?.label ?? "")) };
    case "tool-fileChange":
      return {
        icon: FilePen,
        title: `Edit ${part.input?.changes?.map((change) => change?.path).join(", ") ?? ""}`,
        detail: diffs(part),
      };
    case "dynamic-tool": {
      const title = toolTitle(part.toolName);
      const args = record(part.input);
      const given = args?.length ? fields(args) : undefined;
      const result = part.state === "output-available" ? returned(part.output) : undefined;
      return { icon: part.toolName.startsWith("mcp__") ? Plug : Wrench, title, detail: given || result ? <View class="gap-2">{given}{result}</View> : undefined };
    }
  }
}

/** What a call's row says after its title, while it is not simply done. */
const states: Record<ToolPart["state"], string | null> = {
  "input-streaming": "Running…",
  "input-available": "Running…",
  "approval-requested": "Needs approval",
  "approval-responded": "Running…",
  "output-available": null,
  "output-error": "Failed",
  "output-denied": "Denied",
};

/** The status's color: a failure's, one waiting on the user's (the sidebar's mark for it), else muted. */
const statusTone = { failed: "text-destructive", waiting: "text-warn", none: "text-muted-foreground" };

/** One line of the timeline: an icon, a title, and what opening it shows; one that opens is lit under the pointer. */
export function Row(props: { icon: string; title: string; mono?: boolean; status?: string | null; failed?: boolean; waiting?: boolean; detail?: JSX.Element; open?: boolean; onToggle?: () => void }) {
  const tone = () => statusTone[props.failed ? "failed" : props.waiting ? "waiting" : "none"];
  return (
    <Collapsible reveal open={!!props.open && !!props.detail} content={<View class="gap-2 pt-1 pb-2 pl-6">{props.detail}</View>}>
      <Pressable
        onPress={() => props.onToggle?.()}
        disabled={!props.detail}
        accessibilityLabel={props.title}
        class={`group ${smallHeight} -mx-1.5 flex-row items-center gap-2 rounded-(--radius-control) px-1.5 ${props.detail ? `hover:bg-hover active:bg-selected ${focusRing}` : ""}`}
      >
        <Icon icon={props.icon} size={iconSize.small} class={props.failed ? "text-destructive" : "text-muted-foreground"} />
        <Text class={`line-clamp-1 shrink ${props.mono ? "font-mono text-xs" : "text-sm"} text-muted-foreground ${props.detail ? "group-hover:text-foreground" : ""}`}>{props.title}</Text>
        <If when={props.status}>{(status) => <Text class={`text-xs ${tone()}`}>{status()}</Text>}</If>
        <If when={props.detail}>
          <Glyph icon={props.open ? ChevronDown : ChevronRight} size={iconSize.tiny} class="text-muted-foreground" />
        </If>
      </Pressable>
    </Collapsible>
  );
}

/** Answers a tool approval: this call, like calls for the rest of the session, or no. */
export type Approve = (approvalId: string, decision: ApprovalDecision) => void;
/**
 * The keys that answer a pending approval, the same in a browser (which keeps neither): Mod+Return allows, as it sends
 * from the composer; Escape denies.
 */
export const approvalKeys = { allow: "mod+enter", deny: "escape" } as const;
/** The denials of the shown tool calls waiting for approval, the newest last. */
const waiting = signal<(() => void)[]>([]);
/**
 * Whether a shown tool call waits for approval, so its keys are bound: other bindings of them (the composer's
 * Mod+Return, the session's Escape that stops the turn) stand aside meanwhile, as the newest binding of a key wins.
 */
export const approvalPending = () => waiting().length > 0;
/** Denies the newest call waiting: the composer's Escape while it has the focus, whose text area would keep the key. */
export const denyPending = () => waiting().at(-1)?.();
/** The answers, in the system's order: Allow last, or first on Windows. */
const answers: { decision: ApprovalDecision; label: string; variant: "secondary" | "primary"; shortcut?: string }[] = inDialogOrder([
  { decision: "deny", label: "Deny", variant: "secondary", shortcut: approvalKeys.deny },
  { decision: "allow-session", label: "Allow for session", variant: "secondary" },
  { decision: "allow", label: "Allow", variant: "primary", shortcut: approvalKeys.allow },
] as const);

export function Tool(props: { part: ToolPart; onApprove: Approve }) {
  const error = () => (props.part.state === "output-error" ? props.part.errorText : null);
  const approval = () => (props.part.state === "approval-requested" ? props.part.approval.id : null);
  /** The user's choice, once they open or close it. */
  const opened = signal<boolean | undefined>(undefined);
  /** Closed to its line, unless it needs the user (an approval), or until they close it: a failure, a plan or a question. */
  const open = () => approval() !== null || (opened() ?? (error() !== null || shown().open === true));
  const shown = () => look(props.part);
  // While it waits: its keys, wherever the focus is (Mod+Return over the composer's own); gone once it is answered.
  // Escape gives way to what has the focus and keeps it (an open menu, a popover, a dialog, a text field); the
  // composer hands it on (`denyPending`).
  effect(() => {
    const id = approval();
    if (id === null) return;
    const deny = () => props.onApprove(id, "deny");
    const unbind = [
      keymap.bind(approvalKeys.allow, () => props.onApprove(id, "allow"), { when: "always", overFocused: true }),
      keymap.bind(approvalKeys.deny, deny, { when: "always" }),
    ];
    untracked(() => waiting.update((all) => [...all, deny]));
    return () => {
      unbind.forEach((off) => off());
      untracked(() => waiting.update((all) => all.filter((one) => one !== deny)));
    };
  });
  return (
    <View class={approval() ? "gap-2 rounded-(--radius) border border-border bg-card px-3 py-2" : ""}>
      <Row
        icon={shown().icon}
        title={shown().title}
        mono={props.part.type === "tool-bash"}
        status={shown().status ?? states[props.part.state]}
        failed={props.part.state === "output-error"}
        waiting={props.part.state === "approval-requested"}
        detail={shown().detail}
        open={open()}
        onToggle={() => opened.set(!open())}
      />
      <If when={error()}>{(text) => <Text class="line-clamp-4 pl-6 text-xs text-destructive">{text()}</Text>}</If>
      <If when={approval()}>
        {(id) => (
          <Toolbar accessibilityLabel="Approval" class="flex-row flex-wrap justify-end gap-2">
            <Each of={answers} key={(answer) => answer.decision}>
              {(answer) => <Button label={answer().label} variant={answer().variant} shortcut={answer().shortcut} onPress={() => props.onApprove(id(), answer().decision)} />}
            </Each>
          </Toolbar>
        )}
      </If>
    </View>
  );
}
