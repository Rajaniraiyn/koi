// The composer's text area, in the two forms a platform has. The rich one is
// nsh's RichEditor: `/` and `@` open lists (`completions.ts`), a mention is a
// chip deleted as one character, `code` between backticks takes the code font,
// and its own keys (Return, Alt+Return, Up and Down at the text's edges) run in
// the editor, so they wait for no JS and an input method's Return stays its
// own. A terminal gets a plain text field: what is typed there is sent as it is.
// Either way the draft stays plain text (`@path`), so drafts, history and
// dictation keep working on it. The composer drives both through `Field`.
import { effect, type InputRef, keymap, signal, Text, View } from "nsh";
import {
  Code,
  command,
  createRichEditor,
  defineExtension,
  Document,
  History,
  Input,
  keymap as editorKeys,
  Paragraph,
  RichEditor,
  RichEditorPlugin,
  type RichNodeViewProps,
  richExtension,
  setTextSelection,
  suggestion,
} from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { Icon } from "nsh-icon";
import { Bot, FileText } from "nsh-icon-lucide";
import { takeFocusOnShow } from "../app/focus";
import { imageLimits } from "../host";
import { sendKey } from "../settings/preferences";
import { Tip } from "../ui/icon-button";
import { iconSize } from "../ui/scale";
import { touch } from "../lib/platform";
import { type ComposerSuggestions, completions, listKeys } from "./completions";
import { contentSize, docOf, textOf } from "./mentions";
import { SuggestionList } from "./suggestions";

/** The text area: two lines at first, growing to this, then scrolling. */
const lines = { min: 48, max: 208 };

export type Caret = "start" | "end";

/** What a field reads of the composer, and what it asks of it. */
export type FieldInput = {
  draft: string;
  onDraft: (text: string) => void;
  suggestions?: ComposerSuggestions;
  /** Return (or Alt+Return, `sendOther`): send, if there is anything to send. */
  send: () => void;
  sendOther: () => void;
  /** Images pasted into the text: none where the composer takes none. */
  paste?: (files: File[], tooLarge: { name: string; type: string; size: number }[]) => void;
};

/** The text area, as the composer drives it. */
export type Field = {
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
function plainField(input: FieldInput): Field {
  let node: InputRef | undefined;
  const height = signal(lines.min);
  /** The caret (or selection), as the text area last reported it; at the end at first. */
  const caret = signal({ start: input.draft.length, end: input.draft.length });
  const inDraft = () => ({ start: Math.min(caret().start, input.draft.length), end: Math.min(caret().end, input.draft.length) });
  const autoFocus = takeFocusOnShow();
  return {
    view: (view) => (
      <Input
        ref={(ref) => (node = ref)}
        value={input.draft}
        onChange={({ value }) => input.onDraft(value)}
        onSelectionChange={caret.set}
        onSubmit={() => input.send()}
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
    focus: () => node?.focus(),
    setText: () => {},
    placeCaret: (at) => {
      const place = at === "start" ? 0 : input.draft.length;
      node?.setSelection(place);
      caret.set({ start: place, end: place });
    },
    atStart: () => inDraft().start === 0 && inDraft().end === 0,
    atEnd: () => inDraft().start === input.draft.length && inDraft().end === input.draft.length,
    bindKey: (key, run) => keymap.bind(key, run, { when: "always" }),
  };
}

/** The rich editor: chips for mentions, code in the code font, the lists of `/` and `@`. */
function richField(input: FieldInput): Field {
  // Its own keys, in the editor. Each takes its key only while `capturing`.
  const enterKey = new RichEditorPlugin("send").captureKeys(["Enter"], () => input.send());
  const otherKey = new RichEditorPlugin("send-other").captureKeys(["Alt-Enter"], () => input.sendOther());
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
  const editor = createRichEditor({ extensions: [Document, Paragraph, richExtension("text"), Code, History, MentionChip, keys], doc: docOf(input.draft) });
  effect(() => {
    enterKey.capturing = !touch && sendKey() === "enter";
    otherKey.capturing = !touch;
  });
  const lists = completions(editor, () => input.suggestions);

  /** The draft as the editor last wrote it or was given it. */
  let shown = input.draft;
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
    const draft = input.draft;
    if (draft === shown) return;
    setText(draft);
    placeCaret("end");
  });
  // What the editor did: the draft, its size, and the lists.
  editor.on("transaction", () => {
    const doc = editor.getJSON();
    size.set(contentSize(doc));
    const text = textOf(doc);
    if (text !== shown) {
      shown = text;
      input.onDraft(text);
    }
    lists.follow();
  });

  const autoFocus = takeFocusOnShow();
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
        onPasteFiles={({ paste }) =>
          input.paste?.(
            paste.files.map((file) => new File([file.data], file.name, { type: file.mime })),
            paste.tooLarge.map((file) => ({ name: file.name, type: file.mime, size: file.size })),
          )
        }
        classes={{ placeholder: "text-muted-foreground", marks: { code: "font-mono text-sm bg-muted rounded-xs" } }}
        class="min-h-12 max-h-52 text-base text-foreground"
      />
    ),
    list: (floating) => <SuggestionList items={lists.items()} note={lists.note()} highlighted={lists.highlighted()} onChoose={lists.choose} label={lists.label()} floating={floating} />,
    listAnchor: () => {
      const from = lists.listing()?.range.from;
      // A list the text just left (a sent prompt cleared) has a trigger past its end for a moment.
      const box = from === undefined || from > size() ? undefined : editor.pageCoordsAtPos(from);
      return isBox(box) ? { origin: { x: box.x, y: box.y }, size: { width: box.width, height: box.height } } : undefined;
    },
    showsList: lists.shows,
    listing: lists.listed,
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

/** The text area for this platform: a terminal's plain field, else the rich editor. */
export const createField = (input: FieldInput, plain: boolean): Field => (plain ? plainField(input) : richField(input));

/** Whether `value` is a box as the editor measures one (`pageCoordsAtPos`). */
function isBox(value: unknown): value is { x: number; y: number; width: number; height: number } {
  return typeof value === "object" && value !== null && "x" in value && "y" in value && "width" in value && "height" in value;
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
