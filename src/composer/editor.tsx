// The composer's text area: nsh's RichEditor (chips, commands, code, `/` and `@` lists), or a plain field in a terminal.
// Either way the draft stays plain text (`@path`).
import { cleanup, effect, type InputRef, keymap, signal, Text, untracked, View } from "nsh";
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
import { sessionViews } from "../lib/view-state";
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
  /** The place the draft belongs to, as `lib/view-state` keys it; a change is a switch to another place's draft, whose editor
   * is made anew with its own undo history and caret. None: one place (a draft page, a card). */
  session?: string;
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

/** The caret kept for `at` if it was kept for the draft as it is now. */
const keptFor = (at: string | undefined, draft: string) => {
  const kept = at ? sessionViews.peek(at)?.editor : undefined;
  return kept?.text === draft ? kept : undefined;
};

function plainField(input: FieldInput, at: string | undefined): Field {
  let node: InputRef | undefined;
  const height = signal(lines.min);
  const kept = untracked(() => keptFor(at, input.draft));
  const caret = signal(kept ? { start: kept.anchor, end: kept.head } : { start: input.draft.length, end: input.draft.length });
  const inDraft = () => ({ start: Math.min(caret().start, input.draft.length), end: Math.min(caret().end, input.draft.length) });
  const autoFocus = takeFocusOnShow();
  return {
    TextArea: (view) => (
      <Input
        ref={(ref) => {
          node = ref;
          if (kept) ref.setSelection(kept.anchor, kept.head);
        }}
        value={input.draft}
        onChange={({ value }) => input.onDraft(value)}
        onSelectionChange={(selection) => {
          caret.set(selection);
          if (at) sessionViews.of(at).editor = { text: input.draft, anchor: selection.start, head: selection.end };
        }}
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

/** `switched`: another session's editor stood here before, so a draft without a kept caret is opened at its end. */
function richField(input: FieldInput, at: string | undefined, switched: boolean): Field {
  let alive = true;
  cleanup(() => { alive = false; });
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

  let shown = untracked(() => input.draft);
  const size = signal(contentSize(editor.getJSON()));
  const caret = signal({ from: 1, to: 1 });
  // This session's own place, if it was kept for this draft; else the start, or after the text of a session switched to.
  const inDoc = (pos: number) => Math.max(1, Math.min(pos, contentSize(editor.getJSON()) - 1));
  const kept = untracked(() => keptFor(at, input.draft));
  if (kept) {
    editor.run(setTextSelection(inDoc(kept.anchor), inDoc(kept.head)));
    caret.set({ from: Math.min(inDoc(kept.anchor), inDoc(kept.head)), to: Math.max(inDoc(kept.anchor), inDoc(kept.head)) });
  } else if (switched && shown) {
    editor.run(setTextSelection(inDoc(Number.POSITIVE_INFINITY)));
    caret.set({ from: inDoc(Number.POSITIVE_INFINITY), to: inDoc(Number.POSITIVE_INFINITY) });
  }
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
    if (!alive || input.session !== at || draft === shown) return;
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
    if (!alive || (!length && !decorated)) return;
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
    // An editor let go with its session says nothing of another's draft.
    if (!alive) return;
    const doc = editor.getJSON();
    size.set(contentSize(doc));
    const text = textOf(doc);
    if (text !== shown) {
      shown = text;
      input.onDraft(text);
    }
    // The caret goes with the session as data: the history cannot, and starts again when the session comes back.
    const { anchor, head } = editor.selection;
    if (at && anchor !== undefined && head !== undefined) sessionViews.of(at).editor = { text, anchor, head };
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

/**
 * (upstream: nsh-upstream.md, "RichEditor: no way to put a state back".)
 * The field of whichever session `input.session` names. nsh's editor takes its state when its view is made (a history
 * cannot be exported or put back), so each session gets an editor of its own, made as the session comes to show and
 * let go with it (an `Each` of the one key, as the transcript is): an undo reaches only text typed in its own session, and
 * the caret comes back from the session's view. The field the composer holds is this one's front: it asks whichever is
 * live, and the keys it was asked to bind move to the new one.
 */
export function createField(input: FieldInput, plain: boolean): Field {
  const make = (at: string | undefined, switched: boolean) => (plain ? plainField(input, at) : richField(input, at, switched));
  const live = signal<Field>();
  const wanted: { up?: () => void; down?: () => void } = {};
  const bound: { up?: () => void; down?: () => void } = {};
  /** The field holding the focus, to let the composer know when it goes with its session. */
  let focusedIn: Field | undefined;
  let made = 0;
  const rebind = (field: Field) => {
    for (const key of ["up", "down"] as const) {
      bound[key]?.();
      bound[key] = wanted[key] ? field.bindKey(key, wanted[key]) : undefined;
    }
  };
  return {
    TextArea: (view) => (
      <Each of={[input.session ?? ""]}>
        {(key) => {
          const field = untracked(() => make(key() || undefined, made++ > 0));
          live.set(field);
          untracked(() => rebind(field));
          cleanup(() => {
            if (live() === field) live.set(undefined);
            if (focusedIn === field) {
              focusedIn = undefined;
              view.onBlur();
            }
          });
          return (
            <field.TextArea
              placeholder={view.placeholder}
              class={view.class}
              onFocus={() => ((focusedIn = field), view.onFocus())}
              onBlur={() => {
                if (focusedIn === field) focusedIn = undefined;
                view.onBlur();
              }}
            />
          );
        }}
      </Each>
    ),
    list: (floating) => live()?.list(floating),
    listAnchor: () => live()?.listAnchor(),
    showsList: () => live()?.showsList() ?? false,
    listing: () => live()?.listing() ?? false,
    focus: () => untracked(live)?.focus(),
    blur: () => untracked(live)?.blur(),
    setText: (text) => untracked(live)?.setText(text),
    placeCaret: (place) => untracked(live)?.placeCaret(place),
    atStart: () => live()?.atStart() ?? false,
    atEnd: () => live()?.atEnd() ?? false,
    bindKey: (key, run) => {
      wanted[key] = run;
      const field = untracked(live);
      if (field) {
        bound[key]?.();
        bound[key] = field.bindKey(key, run);
      }
      return () => {
        if (wanted[key] !== run) return;
        wanted[key] = undefined;
        bound[key]?.();
        bound[key] = undefined;
      };
    },
  };
}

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
