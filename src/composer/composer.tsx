// The prompt box, as T3 Code's: one card holding a text area that grows with
// what is typed, and under it a row with the model and permission pickers and
// the send (or, while the agent works and nothing is typed, stop) button. On a
// keyboard Return sends and Shift+Return breaks the line, or the other way
// round as Settings says; Mod+Return always sends. Touch keyboards' Return
// breaks the line. While the agent works a prompt follows up on its turn as
// Settings says (`followUp`: steering it, or queued for when it ends), and
// Alt+Return (Option+Return) does the other; the placeholder and Send's
// tooltip say which. Docked over the conversation, the card is a translucent
// material that blurs what scrolls under it, where the platform blurs a
// backdrop (not Linux; not a terminal, where nothing floats); elsewhere it is
// solid.
//
// The text area is nsh's RichEditor: `/` starting the prompt opens the
// agent's commands, skills and built-ins, `@` the workspace's files (and
// Claude's subagents), each filtered as one types (`suggestions.tsx`): with a
// pointer and room, a popover at the caret; narrow, a part of the card. What
// is still coming, matches nothing or fails says so in the list; a file
// or subagent taken is a chip in the text, deleted as one character, and is
// sent as the agent reads it (`mentions.ts`); `code` between backticks takes
// the code font. The draft stays plain text (`@path`), so drafts, history and
// dictation keep working on it. A terminal keeps a plain text field: what is
// typed there is sent as it is, `@path` included.
//
// It owns its keys, the same in a session and in a new session's draft: Mod+L
// (Alt+L on the web) focuses it; Escape stops the agent's turn while it works
// (and never clears what is typed); Up at the very start of the text recalls
// the prompts sent before and Down at its very end walks back, as a shell's
// history and T3 Code's do, while no images wait. Pasted images attach.
//
// Narrow (a phone, a pane squeezed by panels: the card's own width, not the
// window's), the footer keeps the model's name and shows the permission mode
// as its icon alone, named in its tooltip and to screen readers. A pressed Stop
// holds, off and saying "Stopping…", until the turn has ended (or, should the
// stop go unheard, for `stopGrace`), so a second press cannot land on the Send
// that takes its place. The keyboard's focus in the text area draws the card's
// border a step stronger: visible, without the accent shouting.
import { cleanup, computed, effect, type InputRef, keymap, Overlay, platform, signal, Text, token, View, type ViewRef } from "nsh";
import {
  Button,
  Code,
  chain,
  command,
  createRichEditor,
  defineExtension,
  deleteRange,
  Document,
  History,
  Input,
  insertContent,
  keymap as editorKeys,
  Paragraph,
  RichEditor,
  RichEditorPlugin,
  type RichNodeViewProps,
  type RichRange,
  replaceSuggestion,
  richExtension,
  setSuggestionOpen,
  setTextSelection,
  suggestion,
} from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { Icon } from "nsh-icon";
import { ArrowUp, Bot, FileText } from "nsh-icon-lucide";
import { composerFocused, registerComposer, takeFocusOnShow } from "../app/focus";
import { followUp, sendKey } from "../settings/preferences";
import { focusRing } from "../ui/focus-ring";
import { overComposer } from "../ui/app-keys";
import { Tip } from "../ui/icon-button";
import { blurs } from "../ui/progressive-blur";
import { iconSize } from "../ui/scale";
import { acceptImages, type ImageAttachment } from "./images";
import { type Agent, agents, type FileMatch, type Host, imageLimits, type SlashCommand } from "../host";
import { Spinner } from "../ui/spinner";
import { AttachButton, AttachmentStrip } from "./attachments";
import { DictationButton } from "./dictation";
import { contentSize, docOf, fuzzyMatch, type Mention, textOf } from "./mentions";
import { ModelPicker, type ModelPickerProps } from "./model-picker";
import { PermissionPicker } from "./permission-picker";
import { type Suggestion, SuggestionList } from "./suggestions";
import { approvalKeys, approvalPending, denyPending } from "../conversation/tool";
import { terminal, touch } from "../lib/platform";

/** The text area: two lines at first, growing to this, then scrolling. */
const lines = { min: 48, max: 208 };
/** The card's width, in points, under which its footer is compact (T3 Code's is 620, with more controls in it). */
const compactWidth = 480;
/** How long a pressed Stop holds while the turn goes on, before it can be pressed again (T3 Code's pending stop). */
const stopGrace = 5000;
/** How many files `@` lists. */
const fileLimit = 30;
/** Focuses the composer: Mod+L, or on the web (whose browser keeps Mod+L for its address bar) Alt+L, as `keys` does. */
export const focusKey = platform.os === "web" ? "alt+l" : "mod+l";
/** Sends what is typed as the other follow-up while the agent works (queued instead of steering, or the other way). */
export const otherIntentKey = "alt+enter";

/** What a send asks for: a prompt now, or while the agent works, to steer its turn or to wait for the next. */
export type SendIntent = "send" | "steer" | "queue";

/** What `/` and `@` offer: the session agent's commands, skills and subagents, and the files of its workspace. */
export type ComposerSuggestions = {
  /** The agent's name, as the list's notes say it ("No commands from Claude Code"); its commands are asked once per name. */
  agent: string;
  commands: () => Promise<SlashCommand[]>;
  files: (query: string) => Promise<FileMatch[]>;
};

/** What `agent` offers after `/` and the files after `@`, in `workspace` on `host`: a session's composer and a draft's alike. */
export const suggestionsFor = (host: Host, agent: Agent, workspace: string): ComposerSuggestions => ({
  agent: agents[agent].label,
  commands: () => host.slashCommands(agent, workspace),
  files: (query) => host.findFiles(workspace, query, fileLimit),
});

export function Composer(props: {
  draft: string;
  onDraft: (text: string) => void;
  /** Sends the draft: `send` from Return (while the agent works, as `followUp` says), the other follow-up from Alt+Return. */
  onSend: (intent: SendIntent) => void;
  /** Stops the running turn (Stop, Escape); none: nothing to stop (a draft). */
  onStop?: () => void;
  /** The agent works: a prompt follows up on its turn. */
  busy: boolean;
  /** Sending is not possible now (a draft being made into a session). */
  disabled?: boolean;
  /** The prompts sent before, oldest first: Up and Down walk them. */
  history?: readonly string[];
  /** The session's model picker. */
  model: Omit<ModelPickerProps, "placement" | "compact">;
  /** The session's permission mode picker, next to the model picker. */
  permission?: Omit<Parameters<typeof PermissionPicker>[0], "placement" | "compact">;
  /** Docked under the messages: the model picker opens upward. */
  docked: boolean;
  /** The images going with the next prompt (none: the composer takes no images). */
  attachments?: { images: ImageAttachment[]; onChange: (images: ImageAttachment[]) => void };
  /** What `/` and `@` list; none: they are typed as they are. */
  suggestions?: ComposerSuggestions;
}) {
  /** The card's width; 0 until it is laid out, when a touch screen starts compact. */
  const width = signal(0);
  const compact = () => (width() ? width() < compactWidth : touch);
  /** The `/` and `@` list floats at the caret with a pointer and room; else it is part of the card. */
  const floatingList = () => !touch && !compact();
  /** Stop was pressed (or Escape): it holds, off, until the turn ends. */
  const stopping = signal(false);
  let unheard: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(unheard));
  effect(() => {
    if (!props.busy) (stopping.set(false), clearTimeout(unheard));
  });
  const stop = () => {
    if (!props.onStop || stopping()) return;
    stopping.set(true);
    unheard = setTimeout(() => stopping.set(false), stopGrace);
    props.onStop();
  };
  const images = () => props.attachments?.images ?? [];
  const empty = () => !props.draft.trim() && !images().length;
  const send = (intent: SendIntent = "send") => !empty() && !props.disabled && props.onSend(intent);
  /** Alt+Return: while the agent works, the follow-up Settings does not choose; idle, a send as any. */
  const sendOther = () => send(props.busy ? (followUp() === "steer" ? "queue" : "steer") : "send");
  const attach = (added: ImageAttachment[]) => {
    if (added.length) props.attachments?.onChange([...images(), ...added]);
  };
  /** Pasted images attach (as `imageLimits` allows); text pastes as usual. A terminal pastes text alone. */
  const takesImages = () => Boolean(props.attachments) && !terminal;

  const field = terminal ? plainField(props) : richField(props, { send, sendOther, takesImages, attach });
  let card: ViewRef | undefined;
  const focused = signal(false);
  const onFocus = () => (focused.set(true), composerFocused(true));
  const onBlur = () => (focused.set(false), composerFocused(false));
  /** Focuses the text area with the caret after what is typed (T3 Code's `focusAtEnd`). */
  const focusAtEnd = () => {
    field.focus();
    field.placeCaret("end");
  };
  cleanup(registerComposer({ focus: focusAtEnd }));
  keymap.bind(focusKey, focusAtEnd, { when: "always" });

  // The history: the prompt recalled (its index), while the composer shows it as it was (T3 Code's position), and what
  // was typed before the first Up, which Down past the newest brings back.
  const recalled = signal<number | null>(null);
  const walking = () => {
    const at = recalled();
    return at !== null && props.draft === props.history?.[at] ? at : null;
  };
  let typed = "";
  const recall = (step: -1 | 1) => {
    const history = props.history ?? [];
    const from = walking();
    if (from === null) typed = props.draft;
    const at = (from ?? history.length) + step;
    if (at < 0) return;
    const text = at >= history.length ? typed : history[at];
    recalled.set(at >= history.length ? null : at);
    field.setText(text);
    props.onDraft(text);
    // Up leaves the caret at the start, so Up again goes further back; Down at the end.
    field.placeCaret(step < 0 ? "start" : "end");
  };

  // The app's chords, over the rich editor while it has the focus (a terminal's field lets them by).
  effect(() => {
    if (focused() && !terminal) return overComposer();
  });

  // Its keys, while the text area has the focus. Mod+Return comes before the text area's own line break. While a
  // tool call waits for approval its keys (Mod+Return allows, Escape denies) are the ones bound: these stand aside.
  // While `/` or `@` lists, Escape closes the list and Up and Down move in it.
  /** Whether there are prompts to recall: read once, so a new history array (each streamed word) does not rebind the keys. */
  const recallable = computed(() => !!props.history?.length);
  effect(() => {
    if (!focused()) return;
    const unbind: (() => void)[] = [];
    const listing = field.listing();
    if (!approvalPending()) {
      unbind.push(keymap.bind("mod+enter", () => send(), { when: "always", overFocused: true }));
      // Escape stops a running turn; idle, it does nothing (what is typed stays).
      if (props.busy && props.onStop && !listing) unbind.push(keymap.bind("escape", stop, { when: "always", overFocused: true }));
    } else {
      // The text area would keep Escape from the approval's binding: deny from here.
      unbind.push(keymap.bind(approvalKeys.deny, denyPending, { when: "always", overFocused: true }));
    }
    if (!images().length && recallable() && !listing) {
      if (field.atStart()) unbind.push(field.bindKey("up", () => recall(-1)));
      if (field.atEnd() && walking() !== null) unbind.push(field.bindKey("down", () => recall(1)));
    }
    return () => unbind.forEach((off) => off());
  });

  const intentLabel = () => (followUp() === "queue" ? "Queue for when the turn ends" : "Steer the running turn");
  const otherLabel = () => (followUp() === "queue" ? "steers the running turn instead" : "queues it for when the turn ends");
  const placeholder = () => (!props.busy ? "Ask anything" : followUp() === "queue" ? "Queue a follow-up" : "Steer the agent while it works");
  return (
    <View
      ref={(node) => (card = node)}
      onLayout={({ bounds }) => width.set(bounds.size.width)}
      class={`rounded-(--radius-pane) border shadow-sm ${focused() && !touch ? "border-foreground/25" : "border-border"} ${props.docked && blurs ? "bg-card/80" : "bg-card"}`}
      ios={{ backdropMaterial: "regular" }}
      // Liquid Glass on iOS 26 and macOS 26; elsewhere the blur.
      style={props.docked && blurs ? { backdropFilter: `blur(${token("blur-bar")}px)`, glassEffect: "regular" } : undefined}
    >
      {/* With a pointer and room, the list floats at the caret over the conversation, as a desktop's completions do:
          above it under the conversation, below it in a draft, on the other side when that one has no room. Narrow
          (a phone, a squeezed pane), it is part of the card: rows over the text, so over a touch keyboard, growing the
          card upward; a draft's, which sits higher, under the text. */}
      <If when={field.showsList() && floatingList()}>
        <Overlay
          anchor={field.listAnchor() ?? card}
          placement={props.docked ? "top" : "bottom"}
          align="start"
          offset={4}
          margin={8}
          style={{ width: token("completion-width") }}
        >
          {field.list(true)}
        </Overlay>
      </If>
      <If when={field.showsList() && !floatingList() && props.docked}>{field.list(false)}</If>
      <AttachmentStrip images={images()} onRemove={(index) => props.attachments?.onChange(images().filter((_, at) => at !== index))} />
      <View class="px-4 pt-3.5 pb-2">{field.view({ placeholder: placeholder(), onFocus, onBlur })}</View>
      <If when={field.showsList() && !floatingList() && !props.docked}>{field.list(false)}</If>
      <View class="flex-row items-center gap-1 px-2 pb-2">
        <ModelPicker
          catalog={props.model.catalog}
          agent={props.model.agent}
          model={props.model.model}
          lockedAgent={props.model.lockedAgent}
          onChange={props.model.onChange}
          agentIssues={props.model.agentIssues}
          placement={props.docked ? "top" : "bottom"}
          compact={compact()}
        />
        <If when={props.permission}>
          {(permission) => <PermissionPicker modes={permission().modes} value={permission().value} onChange={permission().onChange} placement={props.docked ? "top" : "bottom"} compact={compact()} />}
        </If>
        <View class="flex-1" />
        <If when={props.attachments}>
          <AttachButton count={images().length} onAttach={attach} />
        </If>
        <DictationButton text={props.draft} onText={props.onDraft} />
        {/* While the agent works, Stop stays; a typed prompt can still be sent, and follows up on the running turn. */}
        <View class="flex-row items-center gap-1.5">
          <If when={props.busy && props.onStop}>
            <Button
              accessibilityLabel="Stop"
              accessibilityState={{ busy: stopping() }}
              disabled={stopping()}
              onPress={stop}
              tooltip={<Tip label={stopping() ? "Stopping…" : "Stop"} shortcut={stopping() ? undefined : "escape"} />}
              class={`size-8 items-center justify-center rounded-full bg-foreground hover:opacity-90 active:opacity-75 disabled:opacity-40 ${focusRing}`}
            >
              <View class="size-2.5 rounded-xs bg-background" />
            </Button>
          </If>
          <If when={!props.busy || !empty()}>
            <Button
              accessibilityLabel={props.busy ? intentLabel() : "Send"}
              disabled={empty() || props.disabled}
              onPress={() => send()}
              tooltip={<Tip label={props.busy ? intentLabel() : "Send"} shortcut={sendKey()} detail={props.busy && !touch ? `${keymap.label(otherIntentKey)} ${otherLabel()}` : undefined} />}
              class={`size-8 items-center justify-center rounded-full bg-primary hover:opacity-90 active:opacity-75 disabled:bg-selected ${focusRing}`}
            >
              <Icon icon={ArrowUp} size={iconSize.base} class={empty() || props.disabled ? "text-muted-foreground" : "text-primary-foreground"} />
            </Button>
          </If>
        </View>
      </View>
    </View>
  );
}

type ComposerProps = Parameters<typeof Composer>[0];
type Caret = "start" | "end";

/** The text area, as the composer drives it: the rich editor, or a terminal's plain field. */
type Field = {
  view: (props: { placeholder: string; onFocus: () => void; onBlur: () => void }) => JSX.Element;
  /** The list of `/` or `@`, while `showsList`: floating at the caret, or part of the card. */
  list: (floating: boolean) => JSX.Element;
  /** Where the list's trigger (`/`, `@`) is on the page, to float the list at; none before the editor is measured. */
  listAnchor: () => { origin: { x: number; y: number }; size: { width: number; height: number } } | undefined;
  /** The list shows: rows, or only a note (searching, nothing found, a failure). */
  showsList: () => boolean;
  /** A list with rows is open: its keys are the list's. */
  listing: () => boolean;
  focus: () => void;
  setText: (text: string) => void;
  placeCaret: (at: Caret) => void;
  atStart: () => boolean;
  atEnd: () => boolean;
  /** Binds Up or Down while the caret is at the edge of the text; returns the unbinding. */
  bindKey: (key: "up" | "down", run: () => void) => () => void;
};

/** A terminal's text field: plain text, `@path` and `/command` typed as they are. */
function plainField(props: ComposerProps): Field {
  let input: InputRef | undefined;
  const height = signal(lines.min);
  /** The caret (or selection), as the text area last reported it; at the end at first. */
  const caret = signal({ start: props.draft.length, end: props.draft.length });
  const placeCaret = (at: number) => {
    input?.setSelection(at);
    caret.set({ start: at, end: at });
  };
  const caretIn = () => ({ start: Math.min(caret().start, props.draft.length), end: Math.min(caret().end, props.draft.length) });
  const autoFocus = takeFocusOnShow();
  return {
    view: (view) => (
      <Input
        ref={(node) => (input = node)}
        value={props.draft}
        onChange={({ value }) => props.onDraft(value)}
        onSelectionChange={caret.set}
        onSubmit={() => !props.disabled && props.draft.trim() && props.onSend("send")}
        onFocus={view.onFocus}
        onBlur={view.onBlur}
        autoFocus={autoFocus}
        multiline
        submitBehavior={sendKey() === "mod+enter" ? "newline" : "submit"}
        onContentSizeChange={({ size }) => height.set(Math.min(lines.max, Math.max(lines.min, size.height)))}
        placeholder={view.placeholder}
        accessibilityLabel="Prompt"
        class="bg-transparent text-base text-foreground placeholder:text-muted-foreground"
        style={{ height: height() }}
      />
    ),
    list: () => undefined,
    listAnchor: () => undefined,
    showsList: () => false,
    listing: () => false,
    focus: () => input?.focus(),
    setText: () => {},
    placeCaret: (at) => placeCaret(at === "start" ? 0 : props.draft.length),
    atStart: () => caretIn().start === 0 && caretIn().end === 0,
    atEnd: () => caretIn().start === props.draft.length && caretIn().end === props.draft.length,
    bindKey: (key, run) => keymap.bind(key, run, { when: "always" }),
  };
}

/** What `/` or `@` is listing: which, where its trigger and query are, and the query. */
type Listing = { kind: "slash" | "mention"; range: RichRange; query: string };

/** The rich editor: chips for mentions, code in the code font, the lists of `/` and `@`. */
function richField(
  props: ComposerProps,
  actions: { send: (intent?: SendIntent) => void; sendOther: () => void; takesImages: () => boolean; attach: (added: ImageAttachment[]) => void },
): Field {
  // Its own keys, in the editor (so they wait for no JS, and an input method's Return stays its own): Return or Alt+Return
  // sends, Up and Down at the text's edges walk the history. Each takes its key only while `capturing`.
  const enterKey = new RichEditorPlugin("send").captureKeys(["Enter"], () => actions.send());
  const otherKey = new RichEditorPlugin("send-other").captureKeys(["Alt-Enter"], actions.sendOther);
  const historyKeys = { up: new RichEditorPlugin("history-up"), down: new RichEditorPlugin("history-down") };
  const historyRuns: { up?: () => void; down?: () => void } = {};
  historyKeys.up.captureKeys(["ArrowUp"], () => historyRuns.up?.());
  historyKeys.down.captureKeys(["ArrowDown"], () => historyRuns.down?.());
  // Before the keymap, so a list's Return takes its row before Return sends or breaks the line.
  const keys = defineExtension({
    name: "composerKeys",
    priority: 1000,
    addProseMirrorPlugins: () => [
      suggestion({ key: "slash", char: "/", startOfLine: true, captureKeys: listKeys, decorationClass: "text-primary" }),
      suggestion({ key: "mention", char: "@", captureKeys: listKeys, decorationClass: "text-primary" }),
      enterKey,
      otherKey,
      historyKeys.up,
      historyKeys.down,
      editorKeys({ "Shift-Enter": command("splitBlock") }),
    ],
  });
  const editor = createRichEditor({ extensions: [Document, Paragraph, richExtension("text"), Code, History, MentionChip, keys], doc: docOf(props.draft) });
  effect(() => {
    enterKey.capturing = !touch && sendKey() === "enter";
    otherKey.capturing = !touch;
  });

  /** The draft as the editor last wrote it or was given it. */
  let shown = props.draft;
  const size = signal(contentSize(editor.getJSON()));
  const caret = signal({ from: 1, to: 1 });
  const setText = (text: string) => {
    shown = text;
    editor.setContent(docOf(text));
  };
  const placeCaret = (at: Caret) => {
    // The size as it is now: a text just set has not been followed yet.
    const pos = at === "start" ? 1 : contentSize(editor.getJSON()) - 1;
    editor.run(setTextSelection(pos));
    caret.set({ from: pos, to: pos });
  };
  // A draft set from outside (another session's, a dictation, a sent prompt cleared): the editor shows it, the caret after it.
  effect(() => {
    const draft = props.draft;
    if (draft === shown) return;
    setText(draft);
    placeCaret("end");
  });

  // The lists.
  const listing = signal<Listing>();
  const items = signal<Suggestion[]>([]);
  /** A quiet line under the rows, or alone: what is still coming, that nothing matched, or why nothing could. */
  const note = signal<string>();
  const highlighted = signal(0);
  /** What a row inserts, by the row's id. */
  let picks = new Map<string, () => void>();
  /** The agent's commands, asked once per agent (a draft's agent can change); a failure is asked again next time. */
  let commands: { agent: string; list: Promise<SlashCommand[]> } | undefined;
  const commandList = (suggestions: ComposerSuggestions) => {
    if (commands?.agent !== suggestions.agent) {
      const list = suggestions.commands();
      const asked = { agent: suggestions.agent, list };
      commands = asked;
      list.catch(() => commands === asked && (commands = undefined));
    }
    return commands.list;
  };
  /** The query the rows are for, so an answer for an older one is dropped. */
  let asked = "";
  /** The files' search running now, which the next waits for. */
  let searching: Promise<unknown> = Promise.resolve();
  const show = (query: string, rows: { item: Suggestion; pick: () => void }[], done: boolean, said?: string) => {
    if (asked !== query) return;
    picks = new Map(rows.map(({ item, pick }) => [item.id, pick]));
    items.set(rows.map(({ item }) => item));
    note.set(said);
    highlighted.set(0);
    // Nothing to take: Return goes on to send or break the line. While rows may still come it waits.
    if (done || rows.length) editor.run(setSuggestionOpen(rows.length > 0, listing()?.kind));
  };
  const list = (now: Listing) => {
    const suggestions = props.suggestions;
    const query = `${now.kind}:${now.query}`;
    if (asked === query || !suggestions) return;
    asked = query;
    const replace = (content: Parameters<typeof insertContent>[0]) => editor.run(chain([deleteRange({ from: now.range.from, to: now.range.to }), insertContent(content)]));
    const mention = (chip: Mention) => () => replace([{ type: "mention", attrs: chip }, { type: "text", text: " " }]);
    const agent = suggestions.agent;
    const commandsOrFailure = commandList(suggestions).then(
      (all): { all: SlashCommand[]; failure?: string } => ({ all }),
      (error: unknown) => ({ all: [], failure: `Couldn't list ${agent}'s commands: ${reason(error)}` }),
    );
    if (now.kind === "slash") {
      // The first time, the agent's CLI starts to answer: a moment.
      if (!items().length) note.set(`Asking ${agent} for its commands…`);
      void commandsOrFailure.then(({ all, failure }) => {
        const offered = all.filter((each) => each.kind !== "agent");
        const rows = ranked(offered, now.query, (each) => each.name).map(({ value, indices }) => ({
          item: { id: `${value.kind}:${value.name}`, kind: value.kind, label: `/${value.name}`, labelIndices: indices.map((at) => at + 1), detail: value.description, hint: value.argumentHint },
          pick: () => editor.run(replaceSuggestion(`/${value.name} `, "slash")),
        }));
        show(query, rows, true, failure ?? (!offered.length ? `No commands from ${agent}` : !rows.length ? `No commands match /${now.query}` : undefined));
      });
      return;
    }
    // Claude's subagents first, as `@agent-name`; then the files, as the host's index ranks them. Each shows as it
    // comes: the files never wait for the agent's CLI to list its subagents, nor the subagents for a workspace's
    // first walk.
    const agentRows = commandsOrFailure.then(({ all }) =>
      ranked(all.filter((each) => each.kind === "agent"), now.query, (each) => each.name).map(({ value, indices }) => ({
        item: { id: `agent:${value.name}`, kind: "agent" as const, label: value.name, labelIndices: indices, detail: value.description },
        pick: mention({ kind: "agent", path: value.name }),
      })),
    );
    // One search at a time, the latest query's: typing fast (or over the network) skips the queries typed past.
    const turn = searching.catch(() => {}).then(() => (asked === query ? suggestions.files(now.query) : undefined));
    searching = turn;
    const fileRows = turn.then(
      (found): { rows: ReturnType<typeof fileRow>[]; failure?: string } => ({ rows: (found ?? []).slice(0, fileLimit).map((match) => fileRow(match, mention)) }),
      (error: unknown) => ({ rows: [], failure: `Couldn't search files: ${reason(error)}` }),
    );
    let first: Awaited<typeof agentRows> | undefined;
    let rest: Awaited<typeof fileRows> | undefined;
    const update = () => {
      const rows = [...(first ?? []), ...(rest?.rows ?? [])];
      const done = Boolean(first && rest);
      const said = rest?.failure ?? (!rest ? "Searching files…" : !rows.length && done ? (now.query ? `No files match ${now.query}` : "No files") : undefined);
      // Until the files come, rows shown for the query before stay rather than blink away.
      if (rows.length || rest || !items().length) show(query, rows, done, said);
    };
    if (!items().length) note.set("Searching files…");
    void agentRows.then((rows) => ((first = rows), update()));
    void fileRows.then((found) => ((rest = found), update()));
  };
  const choose = (index: number) => {
    const item = items()[index];
    if (item) picks.get(item.id)?.();
    editor.focus();
  };
  const listed = () => Boolean(listing() && items().length);
  const showsList = () => Boolean(listing() && (items().length || note()));

  // What the editor did: the draft, its size, and the lists of `/` and `@` with the keys they took.
  const seenKeys = { slash: 0, mention: 0 };
  const follow = () => {
    const doc = editor.getJSON();
    size.set(contentSize(doc));
    const text = textOf(doc);
    if (text !== shown) {
      shown = text;
      props.onDraft(text);
    }
    let now: Listing | undefined;
    for (const kind of ["slash", "mention"] as const) {
      const state = editor.suggestion(kind);
      const pressed = (state?.keyCount ?? 0) - seenKeys[kind];
      seenKeys[kind] = state?.keyCount ?? 0;
      // Commands start the prompt; a `/` starting a later line is text.
      if (!state?.active || !props.suggestions || (kind === "slash" && state.range.from !== 1)) continue;
      now = { kind, range: state.range, query: state.query ?? "" };
      if (pressed > 0 && listed()) press(state.lastKey);
    }
    listing.set(now);
    if (now) list(now);
    else if (asked) {
      // Closed: the next list starts empty, saying what it waits for, rather than showing this one's rows.
      asked = "";
      items.set([]);
      note.set(undefined);
    }
  };
  const press = (key: string | null | undefined) => {
    const count = items().length;
    if (key === "ArrowDown") highlighted.set((highlighted() + 1) % count);
    else if (key === "ArrowUp") highlighted.set((highlighted() - 1 + count) % count);
    else if (key === "Enter" || key === "Tab") choose(highlighted());
  };
  editor.on("transaction", follow);

  const autoFocus = takeFocusOnShow();
  const listLabel = () => (listing()?.kind === "slash" ? "Commands" : "Files and subagents");
  return {
    view: (view) => (
      <RichEditor
        editor={editor}
        autoFocus={autoFocus}
        placeholder={view.placeholder}
        accessibilityLabel="Prompt"
        onFocus={view.onFocus}
        onBlur={view.onBlur}
        onSelectionChange={({ selection }) => caret.set({ from: selection.from, to: selection.to })}
        pasteMaxSize={imageLimits.bytes}
        onPasteFiles={({ paste }) => {
          if (!actions.takesImages()) return;
          const files = paste.files.map((file) => new File([file.data], file.name, { type: file.mime }));
          const tooLarge = paste.tooLarge.map((file) => ({ name: file.name, type: file.mime, size: file.size }));
          if (files.length || tooLarge.length) void acceptImages(props.attachments?.images.length ?? 0, files, tooLarge).then(actions.attach);
        }}
        classes={{ placeholder: "text-muted-foreground", marks: { code: "font-mono text-sm bg-muted rounded-xs" } }}
        class="min-h-12 max-h-52 text-base text-foreground"
      />
    ),
    list: (floating) => <SuggestionList items={items()} note={note()} highlighted={highlighted()} onChoose={choose} label={listLabel()} floating={floating} />,
    listAnchor: () => {
      const from = listing()?.range.from;
      // A list the text just left (a sent prompt cleared) has a trigger past its end for a moment.
      const box = from === undefined || from > size() ? undefined : editor.pageCoordsAtPos(from);
      return isBox(box) ? { origin: { x: box.x, y: box.y }, size: { width: box.width, height: box.height } } : undefined;
    },
    showsList,
    listing: listed,
    focus: () => editor.focus(),
    setText,
    placeCaret,
    atStart: () => caret().from === 1 && caret().to === 1,
    atEnd: () => caret().from === size() - 1 && caret().to === size() - 1,
    bindKey: (key, run) => {
      const plugin = historyKeys[key];
      historyRuns[key] = run;
      plugin.capturing = true;
      return () => {
        plugin.capturing = false;
        historyRuns[key] = undefined;
      };
    },
  };
}

/** Whether `value` is a box as the editor measures one (`pageCoordsAtPos`). */
function isBox(value: unknown): value is { x: number; y: number; width: number; height: number } {
  return typeof value === "object" && value !== null && "x" in value && "y" in value && "width" in value && "height" in value;
}

/** Why a search failed, in a few words: the error's message (a mirror's says why its host refused). */
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\.$/, "");

/** The keys a list takes from the text while it shows a row. */
const listKeys = ["ArrowUp", "ArrowDown", "Enter", "Tab"];

/** `values` whose `name` matches `query`, best first, with where. */
function ranked<T>(values: T[], query: string, name: (value: T) => string) {
  return values
    .flatMap((value) => {
      const match = fuzzyMatch(query, name(value));
      return match ? [{ value, ...match }] : [];
    })
    .sort((a, b) => b.score - a.score);
}

/** A file's row: its name, then its folder, each with the characters matched. */
function fileRow(match: FileMatch, mention: (chip: Mention) => () => void) {
  const slash = match.path.lastIndexOf("/") + 1;
  const indices = match.indices ?? [];
  const item: Suggestion = {
    id: `file:${match.path}`,
    kind: "file",
    label: match.path.slice(slash),
    labelIndices: indices.filter((at) => at >= slash).map((at) => at - slash),
    detail: slash ? match.path.slice(0, slash - 1) : undefined,
    detailIndices: indices.filter((at) => at < slash - 1),
  };
  return { item, pick: mention({ kind: "file", path: match.path }) };
}

/** A mention in the text: a file's name (its path in the tooltip) or a subagent's, as one chip. */
const MentionChip = defineExtension({
  name: "mention",
  node: {
    group: "inline",
    inline: true,
    atom: true,
    selectable: false,
    attrs: { kind: { default: "file" }, path: { default: "" } },
    renderText: "@{path}",
    toDOM: ["span", { "data-mention": { attr: "path" }, "data-kind": { attr: "kind" } }],
    parseDOM: [{ tag: "span[data-mention]", getAttrs: { path: "data-mention", kind: "data-kind" } }],
  },
  addNodeView: () => (chip: RichNodeViewProps) => {
    const agent = () => chip.node.attrs.kind === "agent";
    const path = () => String(chip.node.attrs.path);
    return (
      <View
        accessibilityLabel={`${agent() ? "Subagent" : "File"} ${path()}`}
        tooltip={<Tip label={path()} detail={agent() ? "Subagent" : undefined} />}
        class={`flex-row items-center gap-1 rounded-xs px-1 ${chip.selected ? "bg-selected" : "bg-muted"}`}
      >
        <Icon icon={agent() ? Bot : FileText} size={iconSize.tiny} class="text-muted-foreground" />
        <Text class="text-sm text-foreground">{agent() ? path() : path().slice(path().lastIndexOf("/") + 1)}</Text>
      </View>
    );
  },
});

/** A line over the composer: what keeps a prompt from going as it should, and what to do about it ("Reconnect", "Check again"). `waiting`: it will go once it can. */
export type Notice = { text: string; tone?: "error" | "waiting"; actions?: { label: string; onPress: () => void }[] };

export function ComposerNotice(props: { notice: Notice }) {
  return (
    <View accessibilityLiveRegion="polite" class="min-h-7 flex-row flex-wrap items-center gap-x-1.5 px-1">
      <If when={props.notice.tone === "waiting"}>
        <Spinner size={iconSize.small} />
      </If>
      <Text class={`shrink text-sm ${props.notice.tone === "error" ? "text-destructive" : "text-muted-foreground"}`}>{props.notice.text}</Text>
      <Each of={props.notice.actions ?? []} key="index">
        {(action) => (
          <>
            <Text class="text-sm text-faint">·</Text>
            <Button accessibilityLabel={action().label} onPress={action().onPress} class={`rounded-(--radius-control) hover:opacity-80 active:opacity-60 ${focusRing}`}>
              <Text class="text-sm font-medium text-foreground">{action().label}</Text>
            </Button>
          </>
        )}
      </Each>
    </View>
  );
}

/** A remote machine's connection, as the composer says it: a send waits while it reconnects; offline, Send is off until it is back. */
export function connectionNotice(host: Host): Notice | undefined {
  const connection = host.connection?.();
  if (connection === "reconnecting") return { text: `Reconnecting to ${host.name}…`, tone: "waiting" };
  if (connection === "offline") return { text: `${host.name} is offline`, tone: "error", actions: host.retry ? [{ label: "Reconnect", onPress: host.retry }] : [] };
  return undefined;
}
