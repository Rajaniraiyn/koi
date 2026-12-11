// The composer's text area: nsh's RichEditor (chips, commands, code, `/` and `@` lists), or a plain field in a terminal.
// Either way the draft stays plain text (`@path`).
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
import { Icon } from "../ui/glyph";
import { takeFocusOnShow } from "../lib/focus";
import { attachmentLimits, type SlashCommand } from "../host";
import { sendKey } from "../theme/preferences";
import { iconSize } from "../ui/scale";
import { hardwareKeyboard } from "../lib/input";
import { commandDecorations, commandsIn, mayHoldCommand } from "./commands";
import { type ComposerSuggestions, completions, listKeys } from "./completions";
import { contentSize, docOf, textOf } from "./mentions";
import { SuggestionList } from "./suggestions";
import { Tip } from "../ui/button";
import * as icon from "../ui/icon";

/** A terminal's field grows from two lines to this, then scrolls. */
const lines = { min: 48, max: 208 };

type Caret = "start" | "end";

/** About a frame, in milliseconds. */
const frame = 16;

type FieldInput = {
  draft: string;
  onDraft: (text: string) => void;
  suggestions?: ComposerSuggestions;
  send: () => void;
  sendOther: () => void;
  /** How many characters at the end of the draft dictation may still revise: shown lighter until they settle. */
  provisional: () => number;
  /** Absent where the composer takes no images. */
  paste?: (files: File[], tooLarge: { name: string; type: string; size: number }[]) => void;
};

type Field = {
  /** The text area, a component: its props are read where they bind, so a new placeholder or size changes the area in
   * place and it keeps the focus (made again, it would lose it). `class` sizes it (its least and most height); a
   * terminal's field sizes itself. */
  TextArea: (props: { placeholder: string; onFocus: () => void; onBlur: () => void; class: string }) => JSX.Element;
  list: (floating: boolean) => JSX.Element;
  /** Page box of the list's trigger; none before the editor is measured. */
  listAnchor: () => { origin: { x: number; y: number }; size: { width: number; height: number } } | undefined;
  showsList: () => boolean;
  listing: () => boolean;
  focus: () => void;
  /** Gives the focus up (a phone's keyboard goes down with it). */
  blur: () => void;
  setText: (text: string) => void;
  placeCaret: (at: Caret) => void;
  atStart: () => boolean;
  atEnd: () => boolean;
  /** Binds Up or Down while the caret is at the edge of the text; returns the unbinding. */
  bindKey: (key: "up" | "down", run: () => void) => () => void;
};

function plainField(input: FieldInput): Field {
  let node: InputRef | undefined;
  const height = signal(lines.min);
  const caret = signal({ start: input.draft.length, end: input.draft.length });
  const inDraft = () => ({ start: Math.min(caret().start, input.draft.length), end: Math.min(caret().end, input.draft.length) });
  const autoFocus = takeFocusOnShow();
  return {
    TextArea: (view) => (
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
    blur: () => node?.blur(),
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

function richField(input: FieldInput): Field {
  // Keys run in the editor, so they wait for no JS and an input method's Return stays its own. Each captures only while `capturing`.
  const enterKey = new RichEditorPlugin("send").captureKeys(["Enter"], () => input.send());
  const otherKey = new RichEditorPlugin("send-other").captureKeys(["Alt-Enter"], () => input.sendOther());
  const historyKeys = { up: new RichEditorPlugin("history-up"), down: new RichEditorPlugin("history-down") };
  const provisional = new RichEditorPlugin("provisional");
  const commandMarks = new RichEditorPlugin("commands");
  const historyRuns: { up?: () => void; down?: () => void } = {};
  historyKeys.up.captureKeys(["ArrowUp"], () => historyRuns.up?.());
  historyKeys.down.captureKeys(["ArrowDown"], () => historyRuns.down?.());
  // Before the keymap, so a list's Return takes its row before Return sends or breaks the line.
  const keys = defineExtension({
    name: "composerKeys",
    priority: 1000,
    addProseMirrorPlugins: () => [
      suggestion({ key: "slash", char: "/", captureKeys: listKeys, decorationClass: "text-primary" }),
      suggestion({ key: "mention", char: "@", captureKeys: listKeys, decorationClass: "text-primary" }),
      enterKey,
      otherKey,
      historyKeys.up,
      historyKeys.down,
      provisional,
      commandMarks,
      editorKeys({ "Shift-Enter": command("splitBlock") }),
    ],
  });
  const editor = createRichEditor({ extensions: [Document, Paragraph, richExtension("text"), Code, History, MentionChip, keys], doc: docOf(input.draft) });
  // Return sends only from a hardware keyboard: a soft keyboard's Return breaks the line, as in every messenger.
  effect(() => {
    enterKey.capturing = hardwareKeyboard() && sendKey() === "enter";
    otherKey.capturing = hardwareKeyboard();
  });
  const lists = completions(editor, () => input.suggestions);

  let shown = input.draft;
  const size = signal(contentSize(editor.getJSON()));
  const caret = signal({ from: 1, to: 1 });
  const setText = (text: string) => {
    shown = text;
    editor.setContent(docOf(text));
  };
  const placeCaret = (at: Caret) => {
    // Read fresh: text just set has not been followed yet.
    const pos = at === "start" ? 1 : contentSize(editor.getJSON()) - 1;
    editor.run(setTextSelection(pos));
    caret.set({ from: pos, to: pos });
  };
  // A draft set from outside: show it, the caret after it.
  effect(() => {
    const draft = input.draft;
    if (draft === shown) return;
    setText(draft);
    placeCaret("end");
  });
  // Content/state: the words dictation may still revise read lighter (`muted-foreground`) after the settled text, as
  // Claude's app shows them, and take the text's ink as the recognizer settles them. After the draft's own effect, so
  // the range is the text just set.
  // Typed text with nothing provisional leaves the decorations as they are: no call into the editor per keystroke.
  let decorated = false;
  effect(() => {
    const length = input.provisional();
    if (!length && !decorated) return;
    if (input.draft !== shown) return;
    const end = size() - 1;
    decorated = length > 0;
    editor.setDecorations(provisional.key, decorated ? [{ from: Math.max(1, end - length), to: end, kind: "inline", attrs: { class: "text-muted-foreground" } }] : []);
  });
  // Content: the agent's commands in the text, and the arguments one takes while none follow it (`commands.ts`). Asked
  // of the agent once the text may hold one; the editor is called only when what it draws changes.
  let known: { agent: string; byName: Map<string, SlashCommand> } | undefined;
  let asking: string | undefined;
  let marked = "[]";
  let hinted: { at: number; text: string } | undefined;
  const hint = signal<{ x: number; y: number; height: number; text: string }>();
  let placing: ReturnType<typeof setTimeout> | undefined;
  /**
   * Places the hint at the caret's box at the end of the command's line, again when the text reflows. The view lays a
   * change out a frame after the transaction (`coordsAtPos` answers the text before it, or nothing, until then), so a
   * new hint waits a frame, and another while the position is not laid out yet.
   */
  const placeHint = (tries = 10) => {
    clearTimeout(placing);
    const box = hinted && editor.coordsAtPos(hinted.at);
    hint.set(hinted && isBox(box) ? { x: box.x, y: box.y, height: box.height, text: hinted.text } : undefined);
    if (hinted && !isBox(box) && tries > 0) placing = setTimeout(() => placeHint(tries - 1), frame);
  };
  const markCommands = (doc = editor.getJSON(), text = textOf(doc)) => {
    const source = input.suggestions;
    if (source && known?.agent !== source.agent && asking !== source.agent && mayHoldCommand(text)) {
      const agent = (asking = source.agent);
      lists.commands(source).then(
        (all) => {
          if (asking !== agent) return;
          asking = undefined;
          known = { agent, byName: new Map(all.filter((each) => each.kind !== "agent").map((each) => [each.name, each])) };
          markCommands();
        },
        // Not asked again per keystroke: the `/` list asks, and says why it failed.
        () => {},
      );
    }
    const { anchor, head } = editor.selection;
    const byName = known && known.agent === source?.agent ? known.byName : new Map<string, SlashCommand>();
    const found = commandsIn(doc, byName, anchor === head ? head : undefined);
    if (found.hint?.at !== hinted?.at || found.hint?.text !== hinted?.text) {
      hinted = found.hint;
      hint.set(undefined);
      clearTimeout(placing);
      if (hinted) placing = setTimeout(() => placeHint(), frame);
    }
    const decorations = commandDecorations(found.spans);
    const drawn = JSON.stringify(decorations);
    if (drawn === marked) return;
    marked = drawn;
    editor.setDecorations(commandMarks.key, decorations);
  };
  editor.on("transaction", () => {
    const doc = editor.getJSON();
    size.set(contentSize(doc));
    const text = textOf(doc);
    if (text !== shown) {
      shown = text;
      input.onDraft(text);
    }
    markCommands(doc, text);
    lists.follow();
  });

  const focused = signal(false);
  const autoFocus = takeFocusOnShow();
  return {
    TextArea: (view) => (
      <RichEditor
        editor={editor}
        autoFocus={autoFocus}
        placeholder={view.placeholder}
        accessibilityLabel="Prompt"
        // Input axis: a soft keyboard corrects and capitalizes the prompt as every messenger's field does; a hardware
        // keyboard types it as written (paths, code, straight quotes).
        autoCorrect={!hardwareKeyboard()}
        autoCapitalize={hardwareKeyboard() ? "none" : "sentences"}
        onFocus={() => (focused.set(true), view.onFocus())}
        onBlur={() => (focused.set(false), view.onBlur())}
        onSelectionChange={({ selection }) => caret.set({ from: selection.from, to: selection.to })}
        onContentSizeChange={() => placeHint()}
        contentLayer={
          <If when={focused() ? hint() : undefined}>
            {(at) => (
              // Bounded by the field's end, so in a narrow composer (a phone, a compact window) a long hint ends in an
              // ellipsis inside the field rather than running under Send.
              <Text class="pointer-events-none absolute line-clamp-1 text-base text-muted-foreground" style={{ left: at().x, right: 0, top: at().y, height: at().height }}>
                {at().text}
              </Text>
            )}
          </If>
        }
        pasteMaxSize={attachmentLimits.bytes}
        onPasteFiles={({ paste }) =>
          input.paste?.(
            paste.files.map((file) => new File([file.data], file.name, { type: file.mime })),
            paste.tooLarge.map((file) => ({ name: file.name, type: file.mime, size: file.size })),
          )
        }
        classes={{ placeholder: "text-muted-foreground", marks: { code: "font-mono text-sm bg-muted rounded-xs" } }}
        class={`text-base text-foreground ${view.class}`}
      />
    ),
    list: (floating) => <SuggestionList items={lists.items()} note={lists.note()} highlighted={lists.highlighted()} onChoose={lists.choose} label={lists.label()} floating={floating} />,
    listAnchor: () => {
      const from = lists.listing()?.range.from;
      // A cleared prompt leaves the trigger past the end for a moment.
      const box = from === undefined || from > size() ? undefined : editor.pageCoordsAtPos(from);
      return isBox(box) ? { origin: { x: box.x, y: box.y }, size: { width: box.width, height: box.height } } : undefined;
    },
    showsList: lists.shows,
    listing: lists.listed,
    focus: () => editor.focus(),
    blur: () => editor.blur(),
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

export const createField = (input: FieldInput, plain: boolean): Field => (plain ? plainField(input) : richField(input));

function isBox(value: unknown): value is { x: number; y: number; width: number; height: number } {
  return typeof value === "object" && value !== null && "x" in value && "y" in value && "width" in value && "height" in value;
}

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
        class={`flex-row items-center gap-1 rounded-xs px-1 ${chip.selected ? "bg-primary/30" : "bg-primary/15"}`}
      >
        <Icon icon={agent() ? icon.agent : icon.file} size={iconSize.mark} class="text-primary" />
        <Text class="text-base text-primary">{agent() ? path() : path().slice(path().lastIndexOf("/") + 1)}</Text>
      </View>
    );
  },
});
