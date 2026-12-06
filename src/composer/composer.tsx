// The prompt box. In a compact room it rests as a pill (attach, the placeholder, mic, send) and grows into a card while
// it is in use: the text on top, a row of attach, model, mode, mic and send under it. In a wide room it is always the card.
// Owns its keys in sessions and drafts alike: Mod+L focuses, Escape stops a running turn, Up/Down walk the prompt history while no images wait.
import { cleanup, computed, createMotion, effect, keyboardFrame, keymap, Overlay, reduceMotion, signal, token, untracked, View, type ViewRef } from "nsh";
import { feedback } from "../app/feedback";
import { composerFocused, registerComposer } from "../app/focus";
import { followUp } from "../settings/preferences";
import { approvalKeys, approvalPending, denyPending } from "../conversation/approval";
import { overComposer } from "../ui/app-keys";
import { Surface } from "../ui/material";
import { durations, glide, paced } from "../ui/motion";
import { compact as roomCompact, ownWidths, short } from "../ui/space";
import { coarse, hardwareKeyboard } from "../lib/input";
import { browserChords, cells } from "../lib/traits";
import { AttachButton, AttachmentStrip } from "./attachments";
import { createDictation, DictationButton } from "./dictation";
import { createField } from "./editor";
import { acceptImages, type ImageAttachment } from "./images";
import { ModelPicker, type ModelPickerProps } from "./model-picker";
import { PermissionPicker } from "./permission-picker";
import { promptRecall } from "./recall";
import { holdStop, otherIntent, SendControls, type SendIntent } from "./send-controls";
import type { ComposerSuggestions } from "./completions";
import type { JSX } from "nsh/jsx-runtime";

/** Space: the card's own width in points under which the composer is compact (a pill at rest, a footer of compact
 * chips). Its own threshold, not the window's: the card is narrower than the room it sits in. */
const compactWidth = ownWidths.composer;
/** Browsers keep Mod+L for the address bar. */
const focusKey = browserChords ? "alt+l" : "mod+l";
/** A press within the composer this recently took the focus from its text: the composer is still in use. */
const pressReach = 600;
/** Pill to card and back: one critically damped spring for the height, the corners following on the same beat. */
const grow = { type: "spring", stiffness: 520, damping: 2 * Math.sqrt(520), mass: 1 } as const;

export function Composer(props: {
  draft: string;
  onDraft: (text: string) => void;
  /** `send` from Return (while busy, as `followUp` says), the other follow-up from Alt+Return. */
  onSend: (intent: SendIntent) => void;
  /** None: nothing to stop (a draft). */
  onStop?: () => void;
  busy: boolean;
  disabled?: boolean;
  /** Prompts sent before, oldest first. */
  history?: readonly string[];
  model: Omit<ModelPickerProps, "placement" | "compact">;
  permission?: Omit<Parameters<typeof PermissionPicker>[0], "placement" | "compact">;
  /** Docked under the messages: pickers open upward. */
  docked: boolean;
  /** None: the composer takes no images. */
  attachments?: { images: ImageAttachment[]; onChange: (images: ImageAttachment[]) => void };
  /** None: `/` and `@` are plain text. */
  suggestions?: ComposerSuggestions;
  /** The scroll view it floats over (iOS 26: its bottom edge effect takes the composer's shape). */
  scrollEdge?: ViewRef;
}) {
  // Space: 0 until laid out, when the nearest room's class (a Region's, else the window's) stands in, never the input.
  const width = signal(0);
  const room = roomCompact();
  const compact = () => (width() ? width() < compactWidth : room());
  // A popover at the caret for a pointer with room; for a finger, a band of the card with rows to tap.
  const floatingList = () => !coarse() && !compact();
  const placement = () => (props.docked ? "top" : "bottom");

  const images = () => props.attachments?.images ?? [];
  // Images coming and going glide the card's height rather than jumping it (`glide`: none under reduced motion).
  const setImages = (next: ImageAttachment[]) => glide(() => props.attachments?.onChange(next));
  const attach = (added: ImageAttachment[]) => added.length && setImages([...images(), ...added]);
  const empty = () => !props.draft.trim() && !images().length;
  /** Sends what is typed, if anything may go; says whether it went. */
  const send = (intent: SendIntent = "send") => {
    if (empty() || props.disabled) return false;
    props.onSend(intent);
    return true;
  };
  const sendOther = () => send(props.busy ? otherIntent() : "send");
  const { stopping, stop } = holdStop(() => props.busy, () => props.onStop);

  const field = createField(
    {
      get draft() { return props.draft; },
      onDraft: (text) => props.onDraft(text),
      get suggestions() { return props.suggestions; },
      send,
      sendOther,
      // A terminal pastes text alone.
      paste: (files, tooLarge) => props.attachments && !cells && (files.length || tooLarge.length) && void acceptImages(images().length, files, tooLarge).then(attach),
    },
    cells,
  );
  let card: ViewRef | undefined;
  const focused = signal(false);
  // In use: its text has the focus, or had it until a press within the composer (a chip, the attach menu) took it.
  let pressedAt = Number.NEGATIVE_INFINITY;
  const engaged = signal(false);
  const pressedJustNow = () => Date.now() - pressedAt < pressReach;
  // Input axis: with a finger and no hardware keyboard, taking the focus raises the soft keyboard over the thread, so the
  // text takes it only when asked: a press on the composer, the app's request (`focusAtEnd`, which `app/focus` calls),
  // or its showing with the focus (`takeFocusOnShow`). A focus the platform hands on by itself (Android's, when a
  // focused button that answered an approval goes away) is given back at once.
  const madeAt = Date.now();
  let askedAt = Number.NEGATIVE_INFINITY;
  const asked = () => pressedJustNow() || Date.now() - askedAt < pressReach || Date.now() - madeAt < pressReach;
  const unasked = () => coarse() && !hardwareKeyboard() && !asked();
  const onFocus = () => {
    if (unasked()) return field.blur();
    focused.set(true);
    engaged.set(true);
    composerFocused(true);
  };
  const onBlur = () => (focused.set(false), engaged.set(pressedJustNow()), composerFocused(false));
  // A soft keyboard put away (Android's Back) leaves the text focused but the composer done with, as a messenger's is;
  // raised again by a tap on the text, it is in use again.
  effect(() => {
    const up = keyboardFrame().height > 0;
    untracked(() => focused() && !hardwareKeyboard() && engaged.set(up || pressedJustNow()));
  });
  const dictation = createDictation({ text: () => props.draft, onText: (text) => props.onDraft(text) });
  const expanded = computed(() => !compact() || engaged() || !empty() || field.showsList() || dictation.listening());
  const focusAtEnd = () => {
    askedAt = Date.now();
    field.focus();
    field.placeCaret("end");
  };
  cleanup(registerComposer({ focus: focusAtEnd }));
  keymap.bind(focusKey, focusAtEnd, { when: "always" });

  const history = promptRecall({
    history: () => props.history,
    draft: () => props.draft,
    show: (text, caret) => (field.setText(text), props.onDraft(text), field.placeCaret(caret)),
  });
  // App chords work over the rich editor while it has focus; a terminal's field lets them by.
  effect(() => {
    if (focused() && !cells) return overComposer();
  });
  // Bound while the text area has focus. While a tool call awaits approval its keys (Mod+Return allows, Escape denies)
  // win and these stand aside; while a list shows, Escape and Up/Down are the list's. History is read as a boolean so
  // a new array does not rebind the keys.
  const recallable = computed(() => !!props.history?.length);
  effect(() => {
    if (!focused()) return;
    const unbind: (() => void)[] = [];
    const listing = field.listing();
    if (!approvalPending()) {
      unbind.push(keymap.bind("mod+enter", () => send(), { when: "always", overFocused: true }));
      if (props.busy && props.onStop && !listing) unbind.push(keymap.bind("escape", stop, { when: "always", overFocused: true }));
    } else {
      // The text area would keep Escape from the approval's binding.
      unbind.push(keymap.bind(approvalKeys.deny, denyPending, { when: "always", overFocused: true }));
    }
    if (!images().length && recallable() && !listing) {
      if (field.atStart()) unbind.push(field.bindKey("up", () => history.recall(-1)));
      if (field.atEnd() && history.walking() !== null) unbind.push(field.bindKey("down", () => history.recall(1)));
    }
    return () => unbind.forEach((off) => off());
  });

  // The growth glides on a spring rather than jumping; less motion asked for, it jumps.
  let shape = untracked(expanded);
  effect(() => {
    const now = expanded();
    if (now === shape) return;
    shape = now;
    if (!reduceMotion()) card?.animateLayout(grow);
  });
  /** The pill's ends are half its height: a control and its padding. */
  const corners = () => (expanded() ? token("radius-pane") : token("control") / 2 + 4);
  // One line in a compact room (the pill holds none: it rests only while empty), two in a wide one. The text area keeps
  // its bounds through pill and card: on Android a RichEditor whose bounds change while it takes the focus loses it.
  const textArea = () => `${compact() ? "min-h-6" : "min-h-12"} ${short() ? "max-h-28" : "max-h-52"}`;

  const placeholder = () => (!props.busy ? "Ask anything" : followUp() === "queue" ? "Queue a follow-up" : "Steer the agent while it works");
  const attachButton = () => (
    <If when={props.attachments}>
      <AttachButton count={images().length} onAttach={attach} />
    </If>
  );
  // Send never gives way: the chips beside it truncate first.
  const ending = () => (
    <View class="shrink-0 flex-row items-center gap-1">
      <DictationButton dictation={dictation} />
      <SendControls busy={props.busy} empty={empty()} disabled={props.disabled} stoppable={!!props.onStop} stopping={stopping()} onStop={stop} onSend={() => send() && feedback.sent()} />
    </View>
  );
  return (
    <Surface
      kind={props.docked ? "bar" : "card"}
      ref={(node) => (card = node)}
      onLayout={({ bounds }) => width.set(bounds.size.width)}
      edge={focused() && !coarse() ? "border-foreground/25" : undefined}
      scrollEdge={props.scrollEdge && { scrollView: props.scrollEdge, edge: "bottom" }}
      // The corners' morph; reduced motion (Settings) snaps them.
      class={`overflow-hidden transition-all ${paced.morph} motion-reduce:transition-none`}
      style={{ borderRadius: corners(), borderCurve: "continuous" }}
    >
      <View onTouchStartCapture={() => (pressedAt = Date.now())}>
        {/* Floating at the caret with a pointer and room; narrow, part of the card: over the text when docked, under it in a draft. */}
        <If when={field.showsList() && floatingList()}>
          <Overlay anchor={field.listAnchor() ?? card} placement={placement()} align="start" offset={4} margin={8} class="w-(--completion-width)">
            {field.list(true)}
          </Overlay>
        </If>
        <If when={field.showsList() && !floatingList() && props.docked}>{field.list(false)}</If>
        <AttachmentStrip images={images()} onRemove={(index) => setImages(images().filter((_, at) => at !== index))} />
        {/* One row in the pill, the text alone over the controls in the card; the text area stays the same element, so it keeps the focus. */}
        <View class={expanded() ? "" : "flex-row items-center gap-1 p-1"}>
          <If when={!expanded()}>
            <Appearing class="flex-row items-center">{attachButton()}</Appearing>
          </If>
          {/* The padding around the text is the text area's too: a press there focuses it, as a messenger's whole pill does. */}
          <View class={expanded() ? "px-4 pt-3.5 pb-2" : "flex-1 px-2"} focusable={false} onPress={() => field.focus()}>
            {field.view({ placeholder: placeholder(), onFocus, onBlur, class: textArea() })}
          </View>
          <If when={!expanded()}>
            <Appearing class="flex-row items-center gap-1">{ending()}</Appearing>
          </If>
        </View>
        <If when={field.showsList() && !floatingList() && !props.docked}>{field.list(false)}</If>
        <If when={expanded()}>
          <Appearing class="flex-row items-center gap-1 px-2 pb-2">
            {attachButton()}
            <ModelPicker
              catalog={props.model.catalog}
              agent={props.model.agent}
              model={props.model.model}
              lockedAgent={props.model.lockedAgent}
              onChange={props.model.onChange}
              agentIssues={props.model.agentIssues}
              placement={placement()}
              compact={compact()}
            />
            <If when={props.permission}>
              {(permission) => <PermissionPicker modes={permission().modes} value={permission().value} onChange={permission().onChange} placement={placement()} compact={compact()} />}
            </If>
            <View class="flex-1" />
            {ending()}
          </Appearing>
        </If>
      </View>
    </Surface>
  );
}

/** Controls that come in as the composer changes shape fade in a beat after the height starts moving. */
function Appearing(props: { class: string; children: JSX.Element }) {
  const motion = createMotion({ enter: "fadeIn", delay: durations.beat });
  return (
    <View class={props.class} style={motion.style}>
      {props.children}
    </View>
  );
}
