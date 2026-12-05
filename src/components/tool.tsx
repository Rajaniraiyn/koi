// An agent's tool call with nsh's own elements: a command's output in a
// terminal, edits in a diff view. Parts are typed by the adapters'
// `builtinTools`, and `look` must handle every one: a new tool fails
// `bun check` until it is drawn here. Other (dynamic) tools show their input.
// While a call waits for approval, Mod+Return allows it and Escape denies it,
// from anywhere in the window (the composer too); an open popover or dialog
// keeps its own Escape.
import type { DynamicToolUIPart, ToolUIPart } from "ai";
import { effect, keymap, signal, Text, untracked, View } from "nsh";
import { Button as Pressable, Collapsible, DiffView, Terminal, type TerminalRef, Toolbar } from "nsh/base";
import { Icon } from "nsh-icon";
import { Bot, ChevronDown, ChevronRight, FilePen, FileSearch, FileText, Globe, ListTodo, MessageCircleQuestion, Terminal as TerminalIcon, Wrench } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import type { ApprovalDecision } from "../host";
import type { AgentTools } from "../host/messages";
import { Button, inDialogOrder } from "../ui/button";
import { focusRing } from "../ui/focus-ring";
import { Glyph } from "../ui/glyph";
import { iconSize, smallHeight } from "../ui/scale";

export type ToolPart = ToolUIPart<AgentTools> | DynamicToolUIPart;
type Look = { icon: string; title: string; detail?: JSX.Element };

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

function look(part: ToolPart): Look {
  switch (part.type) {
    case "tool-bash": {
      const title = part.input?.command ?? "";
      // Asking to run, the whole command, wrapped, so a long `rm` or `git push --force` is read before it is allowed.
      if (part.state === "approval-requested") return { icon: TerminalIcon, title, detail: command(title) };
      if (part.state !== "output-available") return { icon: TerminalIcon, title };
      const out = part.output;
      return { icon: TerminalIcon, title, detail: terminal("output" in out ? (out.output ?? "") : [out.stdout, out.stderr].filter(Boolean).join("\n")) };
    }
    case "tool-read":
      return { icon: FileText, title: `Read ${part.input?.file_path ?? ""}` };
    case "tool-write":
      return { icon: FilePen, title: `Write ${part.input?.file_path ?? ""}`, detail: diffs(part) };
    case "tool-edit":
      return { icon: FilePen, title: `Edit ${part.input?.file_path ?? ""}`, detail: diffs(part) };
    case "tool-grep":
      return { icon: FileSearch, title: `Search “${part.input?.pattern ?? ""}”${part.input?.path ? ` in ${part.input.path}` : ""}` };
    case "tool-glob":
      return { icon: FileSearch, title: `Find ${part.input?.pattern ?? ""}` };
    case "tool-webSearch":
      return { icon: Globe, title: `Search the web: ${part.input?.query ?? ""}` };
    case "tool-WebFetch":
      return { icon: Globe, title: `Fetch ${part.input?.url ?? ""}` };
    case "tool-Agent":
      return { icon: Bot, title: `Agent: ${part.input?.description ?? ""}` };
    case "tool-TodoWrite":
      return { icon: ListTodo, title: "Plan", detail: lines((part.input?.todos ?? []).map((todo) => `${todo?.status === "completed" ? "Done" : todo?.status === "in_progress" ? "Now" : "Next"}: ${todo?.content ?? ""}`)) };
    case "tool-AskUserQuestion":
      return { icon: MessageCircleQuestion, title: part.input?.questions?.[0]?.question ?? "Question", detail: lines((part.input?.questions?.[0]?.options ?? []).map((option) => option?.label ?? "")) };
    case "tool-fileChange":
      return {
        icon: FilePen,
        title: `Edit ${part.input?.changes?.map((change) => change?.path).join(", ") ?? ""}`,
        detail: diffs(part),
      };
    case "dynamic-tool":
      return { icon: Wrench, title: `${part.toolName} ${JSON.stringify(part.input ?? "")}` };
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
  const opened = signal(false);
  /** Closed to its line, unless the user opened it or it needs them. */
  const open = () => opened() || approval() !== null || error() !== null;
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
        status={states[props.part.state]}
        failed={props.part.state === "output-error"}
        waiting={props.part.state === "approval-requested"}
        detail={shown().detail}
        open={open()}
        onToggle={() => opened.set(!opened())}
      />
      <If when={error()}>{(text) => <Text class="pl-6 text-xs text-destructive">{text()}</Text>}</If>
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
