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
// A row about a file says it relative to the workspace; on the desktops,
// resting on it shows a hover card with its full path and what to do with it
// (Open, View diff); a context menu (the system's: right-click, long press)
// has the same actions. A subagent's call (Claude's Agent, Codex's spawned
// agent) is its run in a line: its status, its steps, its last one, Open.
import { isTextUIPart, isToolUIPart } from "ai";
import { Clipboard, context, effect, keymap, signal, Text, token, untracked, View } from "nsh";
import { display } from "../settings";
import { Button as Pressable, Collapsible, DiffView, HoverCard, Terminal, type TerminalRef, TextView, Toolbar } from "nsh/base";
import { Icon } from "nsh-icon";
import {
  Bot, ChevronDown, ChevronRight, Circle, CircleCheck, CircleDot, Copy, FileDiff, FilePen, FileSearch, FileText, Globe, ListTodo, MessageCircleQuestion, PanelRight, Plug,
  Terminal as TerminalIcon, Wrench,
} from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import type { ApprovalDecision, Host } from "../host";
import { type AgentPart, type SubagentRun, type SubagentStatus, startsSubagent, statusOf, stepCalls, subagentRun, type ToolPart } from "../host/messages";
import { touch } from "../nav";
import { openPanel } from "../panels";
import { Button, inDialogOrder } from "../ui/button";
import { focusRing } from "../ui/focus-ring";
import { Glyph } from "../ui/glyph";
import { ContextMenu, type MenuAction } from "../ui/menu";
import { iconSize, smallHeight } from "../ui/scale";
import { Spinner } from "../ui/spinner";

export type { ToolPart };

/**
 * The session the shown calls are in, which their actions open panels beside (a file, a diff, a subagent's work) and
 * whose workspace their relative paths are in. Without one (a preview of a part alone) the rows have no actions.
 */
export const ToolScope = context<{ host: Host; session: string } | undefined>(undefined);
const workspaceIn = (scope: ReturnType<typeof ToolScope>) => scope?.host.sessions().find((session) => session.id === scope.session)?.workspace;

/** `path` on the session's machine: as given when absolute, else in `workspace`. */
export const resolvePath = (path: string, workspace: string | undefined) =>
  !workspace || path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path) ? path : `${workspace.replace(/\/$/, "")}/${path}`;
/** `path` as a row says it: relative to `workspace` when inside it. */
export const shortPath = (path: string, workspace: string | undefined) => {
  const root = workspace?.replace(/\/$/, "");
  return root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
};

/**
 * A call's row: `status` says how a finished call ended where that is news (a command's exit code); `open`: shown open
 * (a plan, a question). `file`: the file it is about (`changed`: it changed it); `card`: what resting on it previews.
 */
type Look = { icon: string; title: string; status?: string; detail?: JSX.Element; open?: boolean; file?: { path: string; changed?: boolean }; card?: JSX.Element };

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
  <DiffView oldValue={props.oldValue} newValue={props.newValue} patch={props.patch} language={props.path} layout="unified" softWrap={display().wrapLines} fontSize={token("text-code")} class={props.class ?? frame} style={props.class ? undefined : { height: fit(diffLines(props), 20, 320, 2) }} />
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

const linesOf = (text?: string) => (text ? text.replace(/\n$/, "").split("\n") : []);
/** The lines a change adds and removes: a patch's `+` and `-` lines, or what before and after do not share (their longest common run of lines, up to a size). */
export function lineCounts(change: FileChange) {
  if (change.patch !== undefined) {
    const lines = linesOf(change.patch).filter((line) => !line.startsWith("+++") && !line.startsWith("---"));
    return { added: lines.filter((line) => line.startsWith("+")).length, removed: lines.filter((line) => line.startsWith("-")).length };
  }
  const before = linesOf(change.oldValue);
  const after = linesOf(change.newValue);
  if (before.length * after.length > 1_000_000) return { added: after.length, removed: before.length };
  // The longest common subsequence's length, one row at a time.
  let row = new Array<number>(after.length + 1).fill(0);
  for (const line of before) {
    const next = [0];
    for (let j = 0; j < after.length; j++) next.push(line === after[j] ? row[j] + 1 : Math.max(row[j + 1], next[j]));
    row = next;
  }
  const kept = row[after.length];
  return { added: after.length - kept, removed: before.length - kept };
}
/** A call's added and removed lines over all its files. */
const countsOf = (part: ToolPart) =>
  changesOf(part).map(lineCounts).reduce((sum, each) => ({ added: sum.added + each.added, removed: sum.removed + each.removed }), { added: 0, removed: 0 });
/** "+12 −3", in the diff's colors. */
export const Counts = (props: { added: number; removed: number }) => (
  <View accessibilityLabel={`${props.added} added, ${props.removed} removed`} class="flex-row gap-1">
    <Text class="font-mono text-xs text-up">+{props.added}</Text>
    <Text class="font-mono text-xs text-down">−{props.removed}</Text>
  </View>
);
/** A command in full, wrapped in the code font. */
const command = (text: string) => (
  <View selectable class={`${frame} px-2.5 py-2`}>
    <Text accessibilityLabel="Command" class="font-mono text-xs text-foreground">{text}</Text>
  </View>
);
const lines = (items: string[]) => <Text class="text-sm text-foreground/80">{items.join("\n")}</Text>;
/** Words a tool returned (a fetched page's answer, an agent's report), as Markdown, quieter than the agent's own. */
const prose = { root: "text-sm text-foreground/80", code: "rounded-sm bg-muted px-1 font-mono text-xs", codeBlock: "overflow-hidden rounded-lg border border-border bg-card", codeBlockCode: "font-mono text-(length:--text-code)" };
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

/** What resting on a file's row shows: its full path, and what the call changed in it. */
const fileCard = (path: string, counts?: { added: number; removed: number }) => (
  <View selectable class="gap-1">
    <Text class="font-mono text-xs text-popover-foreground">{path}</Text>
    <If when={counts}>{(counts) => <Counts {...counts()} />}</If>
  </View>
);
/** What resting on a command's row shows: the command in full, wrapped (its row cuts it to a line). */
const commandCard = (text: string) => (
  <View selectable>
    <Text class="font-mono text-xs text-popover-foreground">{text}</Text>
  </View>
);

/** A file call's look: its verb and path (relative to the workspace), its card the full path. */
function fileLook(icon: string, verb: string, path: string, workspace: string | undefined, changed: ToolPart | undefined, detail?: JSX.Element): Look {
  const full = resolvePath(path, workspace);
  return { icon, title: `${verb} ${shortPath(full, workspace)}`, detail, file: path ? { path: full, changed: !!changed } : undefined, card: path ? fileCard(full, changed && countsOf(changed)) : undefined };
}

function look(part: ToolPart, workspace?: string): Look {
  switch (part.type) {
    case "tool-bash": {
      const title = part.input?.command ?? "";
      const card = title.length > 60 || title.includes("\n") ? commandCard(title) : undefined;
      // Asking to run, the whole command, wrapped, so a long `rm` or `git push --force` is read before it is allowed.
      if (part.state === "approval-requested") return { icon: TerminalIcon, title, detail: command(title) };
      if (part.state !== "output-available") return { icon: TerminalIcon, title, card };
      // A command that exited non-zero still ran: its output, and its exit code as a quiet status.
      const { text, status } = ran(part.output);
      return { icon: TerminalIcon, title, status, card, detail: text.trim() ? terminal(text) : undefined };
    }
    case "tool-read":
      return fileLook(FileText, "Read", part.input?.file_path ?? "", workspace, undefined);
    case "tool-write":
      return fileLook(FilePen, "Write", part.input?.file_path ?? "", workspace, part, diffs(part));
    case "tool-edit":
      return fileLook(FilePen, "Edit", part.input?.file_path ?? "", workspace, part, diffs(part));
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
    case "tool-fileChange": {
      const paths = (part.input?.changes ?? []).map((change) => change?.path ?? "");
      if (paths.length === 1) return fileLook(FilePen, "Edit", paths[0], workspace, part, diffs(part));
      const full = paths.map((path) => resolvePath(path, workspace));
      return { icon: FilePen, title: `Edit ${full.map((path) => shortPath(path, workspace)).join(", ")}`, detail: diffs(part), card: fileCard(full.join("\n"), countsOf(part)) };
    }
    case "tool-spawnAgent": {
      const said = part.input?.agentPath || part.input?.prompt?.split("\n", 1)[0] || "";
      return { icon: Bot, title: said ? `Agent: ${said}` : "Agent", detail: part.input?.prompt ? words(part.input.prompt) : undefined };
    }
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
/** A hover card's look: the app's popover surface. */
export const cardClass = "max-w-[28rem] gap-2 rounded-(--radius) border border-border bg-popover p-3 shadow-lg";

/**
 * One line of the timeline: an icon (a turning ring while it runs), a title, and what opening it shows; one that opens
 * is lit under the pointer. `trailing`: after its status (a change's counts); `card`: what resting on it shows, on the
 * desktops (a touch screen's press opens the row); `menu`: its context menu's actions.
 */
export function Row(props: {
  icon: string;
  title: string;
  mono?: boolean;
  status?: string | null;
  failed?: boolean;
  waiting?: boolean;
  running?: boolean;
  trailing?: JSX.Element;
  detail?: JSX.Element;
  open?: boolean;
  onToggle?: () => void;
  card?: JSX.Element;
  menu?: { items: MenuAction[]; onSelect: (id: string) => void };
}) {
  const tone = () => statusTone[props.failed ? "failed" : props.waiting ? "waiting" : "none"];
  const line = () => (
    <Pressable
      onPress={() => props.onToggle?.()}
      disabled={!props.detail}
      accessibilityLabel={props.title}
      class={`group ${smallHeight} -mx-1.5 flex-row items-center gap-2 rounded-(--radius-control) px-1.5 ${props.detail ? `hover:bg-hover active:bg-selected ${focusRing}` : ""}`}
    >
      <If when={!props.running} else={<Spinner size={iconSize.small} />}>
        <Icon icon={props.icon} size={iconSize.small} class={props.failed ? "text-destructive" : "text-muted-foreground"} />
      </If>
      <Text class={`line-clamp-1 shrink ${props.mono ? "font-mono text-xs" : "text-sm"} text-muted-foreground ${props.detail ? "group-hover:text-foreground" : ""}`}>{props.title}</Text>
      <If when={props.status}>{(status) => <Text class={`text-xs ${tone()}`}>{status()}</Text>}</If>
      {props.trailing}
      <If when={props.detail}>
        <Glyph icon={props.open ? ChevronDown : ChevronRight} size={iconSize.tiny} class="text-muted-foreground" />
      </If>
    </Pressable>
  );
  const carded = () => (props.card && !touch ? <HoverCard trigger={line()} placement="bottom" align="start" offset={4} margin={8} popupClass={cardClass}>{props.card}</HoverCard> : line());
  return (
    <Collapsible reveal open={!!props.open && !!props.detail} content={<View class="gap-2 pt-1 pb-2 pl-6">{props.detail}</View>}>
      <If when={props.menu} else={carded()}>
        {(menu) => <ContextMenu items={menu().items} onSelect={menu().onSelect}>{carded()}</ContextMenu>}
      </If>
    </Collapsible>
  );
}

/** A file row's actions, where the row is in a session: open the file, view what this reply changed in it, copy its path. */
function fileActions(scope: ReturnType<typeof ToolScope>, file: { path: string; changed?: boolean } | undefined, turn: string | undefined) {
  if (!scope || !file) return undefined;
  const items: MenuAction[] = [
    { id: "open", label: "Open", icon: PanelRight },
    ...(file.changed ? [{ id: "diff", label: "View diff", icon: FileDiff }] : []),
    { id: "copy", label: "Copy path", icon: Copy, separated: true },
  ];
  const onSelect = (id: string) => {
    if (id === "open") openPanel(scope.host, scope.session, { kind: "file", path: file.path });
    else if (id === "diff") openPanel(scope.host, scope.session, { kind: "changes", path: file.path, turn });
    else void Clipboard.writeText(file.path);
  };
  return { items, onSelect };
}

/** A file row's buttons, in its card and under its diff: Open, and View diff for a change. */
function FileButtons(props: { actions: NonNullable<ReturnType<typeof fileActions>> }) {
  return (
    <View class="flex-row flex-wrap gap-2">
      <Each of={props.actions.items.filter((item) => item.id !== "copy")} key={(item) => item.id}>
        {(item) => <Button label={item().label} icon={item().icon} onPress={() => props.actions.onSelect(item().id)} class="self-start" />}
      </Each>
    </View>
  );
}

/** `content` with a file's buttons under it, where it has any. */
const withButtons = (content: JSX.Element | undefined, actions: ReturnType<typeof fileActions>) =>
  content && actions ? (
    <View class="gap-2">
      {content}
      <FileButtons actions={actions} />
    </View>
  ) : (
    content
  );

/** Seconds as T3 Code says them: "8s", "1m 05s", and past an hour "1h 15m". */
export const elapsed = (seconds: number) =>
  seconds < 60
    ? `${seconds}s`
    : seconds < 3600
      ? `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`
      : `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;

/** The time, once a second while `active` holds (a running subagent's elapsed time). */
export function ticking(active: () => boolean) {
  const now = signal(Date.now());
  effect(() => {
    if (!active()) return;
    const timer = setInterval(() => now.set(Date.now()), 1000);
    return () => clearInterval(timer);
  });
  return now;
}

/** One step of a subagent (or any part) in a line: a call's title, the first line of its words, or that it thought. */
export function stepTitle(part: AgentPart, workspace?: string) {
  // Words in a line, without their Markdown's marks.
  if (isTextUIPart(part)) return part.text.trim().split("\n", 1)[0].replace(/\*\*|__|`/g, "").replace(/^[#>\s]+/, "");
  if (part.type === "reasoning") return part.state === "streaming" ? "Thinking" : "Thought";
  if (isToolUIPart(part)) return look(part, workspace).title;
  return "";
}

/** A subagent's status as its row says it. */
export const subagentStates: Record<SubagentStatus, string> = { running: "Running…", done: "Done", failed: "Failed", stopped: "Stopped", background: "In the background" };

/** A run's facts: its name, steps, last step, and how long it took (or has taken, at `now`). */
export function runFacts(run: SubagentRun, live: boolean, now: number, workspace?: string) {
  const info = run.info;
  const status = statusOf(run, live);
  const calls = stepCalls(run).length;
  const steps = Math.max(calls, info?.usage?.toolUses ?? 0);
  const last = run.steps.findLast((part) => stepTitle(part, workspace));
  const input = run.call?.input;
  const given = (key: string) => {
    const value: unknown = typeof input === "object" && input !== null ? Reflect.get(input, key) : undefined;
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };
  const description = info?.description ?? given("description") ?? given("agentPath") ?? info?.prompt?.split("\n", 1)[0] ?? given("prompt")?.split("\n", 1)[0];
  const type = info?.agentType ?? given("subagent_type");
  const ms = info?.endedAt !== undefined ? info.endedAt - info.startedAt : status === "running" && info ? now - info.startedAt : info?.usage?.durationMs;
  return {
    status,
    name: description ?? type ?? "Subagent",
    type,
    steps,
    last: last ? stepTitle(last, workspace) : info?.summary,
    took: ms === undefined ? undefined : elapsed(Math.max(0, Math.floor(ms / 1000))),
  };
}
/** "3 steps". */
export const stepsSaid = (n: number) => `${n} step${n === 1 ? "" : "s"}`;
/** Whether `run`'s reply is still streaming. */
export const runLive = (scope: { host: Host; session: string }, run: SubagentRun) => {
  const chat = scope.host.chat(scope.session);
  return (chat.status === "streaming" || chat.status === "submitted") && chat.messages.at(-1)?.id === run.message.id;
};

/**
 * A subagent's call: its run in a line (a turning ring while it runs, its name, how many steps, how long), its last
 * step under it while it runs, Open into its panel; opening the row shows its task and its report. Outside a session,
 * the call as any other.
 */
function SubagentCall(props: { part: ToolPart; onApprove: Approve }) {
  const scope = ToolScope();
  const run = () => (scope ? subagentRun(scope.host.chat(scope.session).messages, props.part.toolCallId) : undefined);
  const live = () => {
    const shown = run();
    return !!scope && !!shown && runLive(scope, shown);
  };
  const now = ticking(() => live() && run()?.info?.status === "running");
  const facts = () => {
    const shown = run();
    return shown ? runFacts(shown, live(), now(), workspaceIn(scope)) : undefined;
  };
  const opened = signal(false);
  const report = () => run()?.info?.result ?? run()?.info?.error;
  const prompt = () => run()?.info?.prompt;
  return (
    <If when={facts()} else={<Plain part={props.part} onApprove={props.onApprove} />}>
      {(facts) => (
        <View class="gap-0.5">
          <View class="flex-row items-center gap-2">
            <View class="min-w-0 flex-1">
              <Row
                icon={Bot}
                title={facts().type && facts().type !== facts().name ? `${facts().type}: ${facts().name}` : facts().name}
                running={facts().status === "running"}
                failed={facts().status === "failed"}
                status={[subagentStates[facts().status], facts().steps ? stepsSaid(facts().steps) : "", facts().took ?? ""].filter(Boolean).join(" · ")}
                detail={
                  prompt() || report() ? (
                    <View class="gap-2">
                      <If when={prompt()}>{(text) => <Text class="line-clamp-4 text-sm text-muted-foreground">{text()}</Text>}</If>
                      <If when={report()}>{(text) => words(text())}</If>
                    </View>
                  ) : undefined
                }
                open={opened()}
                onToggle={() => opened.set(!opened())}
              />
            </View>
            <Button
              label="Open"
              variant="ghost"
              accessibilityLabel={`Open ${facts().name}`}
              onPress={() => scope && openPanel(scope.host, scope.session, { kind: "subagent", toolCallId: props.part.toolCallId })}
              class="h-7 px-2"
            />
          </View>
          <If when={facts().status === "running" ? facts().last : undefined}>
            {(last) => <Text class="line-clamp-1 pl-6 text-xs text-muted-foreground">{last()}</Text>}
          </If>
        </View>
      )}
    </If>
  );
}

/** The reply a call is in (its id is the turn a changes panel shows), in the session's chat. */
const turnOf = (scope: ReturnType<typeof ToolScope>, toolCallId: string) =>
  scope?.host.chat(scope.session).messages.findLast((message) => message.parts.some((part) => "toolCallId" in part && part.toolCallId === toolCallId))?.id;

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

/** A tool call's row: a subagent's as its run, any other as itself. */
export function Tool(props: { part: ToolPart; onApprove: Approve }) {
  return (
    <If when={startsSubagent(props.part) && props.part.state !== "approval-requested"} else={<Plain part={props.part} onApprove={props.onApprove} />}>
      <SubagentCall part={props.part} onApprove={props.onApprove} />
    </If>
  );
}

function Plain(props: { part: ToolPart; onApprove: Approve }) {
  const scope = ToolScope();
  const error = () => (props.part.state === "output-error" ? props.part.errorText : null);
  const approval = () => (props.part.state === "approval-requested" ? props.part.approval.id : null);
  /** The user's choice, once they open or close it. */
  const opened = signal<boolean | undefined>(undefined);
  /** Closed to its line, unless it needs the user (an approval), or until they close it: a failure, a plan or a question. */
  const open = () => approval() !== null || (opened() ?? (error() !== null || shown().open === true || display().expandTools));
  const shown = () => look(props.part, workspaceIn(scope));
  const actions = () => fileActions(scope, shown().file, turnOf(scope, props.part.toolCallId));
  const running = () => props.part.state === "input-streaming" || props.part.state === "input-available" || props.part.state === "approval-responded";
  const counts = () => {
    const counts = shown().file?.changed && props.part.state !== "approval-requested" ? countsOf(props.part) : undefined;
    return counts && (counts.added || counts.removed) ? counts : undefined;
  };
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
        running={running()}
        trailing={<If when={counts()}>{(counts) => <Counts {...counts()} />}</If>}
        detail={withButtons(shown().detail, shown().file?.changed ? actions() : undefined)}
        card={withButtons(shown().card, actions())}
        menu={actions()}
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
