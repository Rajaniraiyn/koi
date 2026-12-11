// The prompt box. In a compact room it rests as a pill (attach, the placeholder, mic, send) and grows into a card while
// it is in use: the text on top, a row of attach, model, mode, mic and send under it. In a wide room it is always the card.
// Its tray (`tray.tsx`) stands on its top edge: what the next prompt acts on or waits behind.
// Owns its keys in sessions and drafts alike: Mod+L focuses, Escape stops a running turn, Up/Down walk the prompt history while no files wait.
import { type Effort, type NativeChoice, type NativeOption, type OptionValue } from "../harness/settings";
import { ChoiceRow, ChoiceSection, Picker, PickerPanel } from "../ui/picker";
import { ToggleSwitch } from "../ui/switch";
import { MenuTrigger } from "../ui/menu";
import { cleanup, computed, createMotion, effect, Keyboard, keyboardFrame, keymap, Overlay, signal, Text, token, untracked, View, type ViewRef } from "nsh";
import { feedback } from "../ui/feedback";
import { composerFocused, registerComposer } from "../lib/focus";
import { followUp } from "../theme/preferences";
import { approvalKeys, approvalPending, denyPending } from "../lib/approval";
import { overComposer } from "../upstream/composer-chords";
import { Surface } from "../ui/material";
import { durations, glide, glides, paced, pressReach } from "../ui/motion";
import { overlay, pill } from "../ui/scale";
import { SheetHost } from "../ui/sheet";
import { ComposerTray } from "./tray";
import { compact as roomCompact, ownWidths, short } from "../ui/space";
import { coarse, direct, hardwareKeyboard } from "../lib/input";
import { cells } from "../lib/traits";
import { AttachButton, AttachmentStrip } from "./attachments";
import { createDictation, DictationButton, StopDictation } from "./dictation";
import { createField } from "./editor";
import { acceptFiles, type Attachment } from "./files";
import { ModelPicker, type ModelPickerProps } from "./model-picker";
import { PermissionPicker } from "./permission-picker";
import { promptRecall, type RecallPrompt } from "./recall";
import { Face, holdStop, otherIntent, RoundSlot, SendControls, type SendIntent } from "./send-controls";
import type { ComposerSuggestions } from "./completions";
import type { JSX } from "nsh/jsx-runtime";
import * as icon from "../ui/icon";

/** Pill to card and back: one critically damped spring for the height; the corners stay as they are. */
const grow = { type: "spring", stiffness: 520, damping: 2 * Math.sqrt(520), mass: 1 } as const;

/**
 * The press handler of a page around a composer, where no scroll view is (a draft's hero, a session not started): a tap
 * there puts the soft keyboard away, as a messenger's does, and the composer's text loses the focus, so an empty one
 * rests as a pill again. A thread's list does it by itself (nsh: a scroll view's `keyboardShouldPersistTaps`), and its
 * controls take the tap. Input axis: only for a finger typing on the soft keyboard; a mouse's click on the page leaves the
 * focus where it is, as desktop apps do. Read it in a binding.
 */
export const tapPutsKeyboardAway = () => (coarse() && !hardwareKeyboard() ? () => Keyboard.dismiss() : undefined);

/**
 * The band under a composer floating over the page's bottom edge (a draft's, a session's dock), as a class, so it sits
 * at the same height in both: over the home indicator, a page inset (16) as the messengers' pills float; over the soft
 * keyboard, or in a short room, twice the pill's inset (8: the composer's own band round its controls, doubled), so
 * it rides close on the keyboard as ChatGPT's (12) and Gemini's do rather than standing off it. Read it in a binding.
 */
export const composerBand = () => (keyboardFrame().height > 0 || short() ? "pb-2" : "pb-4");

/** What the field says in each state: one short line each (a phone's field is ~170 points across). */
export const placeholders = { listening: "Listening…", idle: "Ask anything", queue: "Queue a follow-up", steer: "Steer the agent" } as const;

/**
 * Where each part of the composer's grid (`auto | 1fr | auto`) sits in each shape. The pill is one row: attach, the text,
 * the end's controls (mic, Send or Stop). The card puts the text alone on a first row across the grid and the controls on
 * a second, the chips in the middle column. Only the placement changes between them, never the views, so pill to card is
 * one layout animation in which attach and Send move with the edge they stand on.
 */
const places = {
  pill: { attach: "col-start-1 row-start-1", text: "col-start-2 row-start-1 px-2", ending: "col-start-3 row-start-1" },
  card: { attach: "col-start-1 row-start-2", text: "col-span-full row-start-1", chips: "col-start-2 row-start-2", ending: "col-start-3 row-start-2" },
} as const;

/** The token of each corner the composer takes. */
const cornerTokens = { pill: "radius-pill", pane: "radius-pane" } as const;

export function Composer(props: {
  draft: string;
  onDraft: (text: string) => void;
  /** Which place the draft belongs to, when the composer stays while it changes (a conversation's session): the editor's undo
   * history and caret are that place's own, and dictation writes to the place it started in, stopping when this changes.
   * `write` puts text in that place's draft whichever is shown by then. None: one place. */
  session?: { key: string; write: (text: string) => void };
  /** `send` from Return (while busy, as `followUp` says), the other follow-up from Alt+Return. */
  onSend: (intent: SendIntent) => void;
  /** None: nothing to stop (a draft). */
  onStop?: () => void;
  busy: boolean;
  disabled?: boolean;
  /** Prompts sent before, oldest first. */
  history?: readonly RecallPrompt[];
  loadEarlierPrompts?: () => Promise<void>;
  model: Omit<ModelPickerProps, "placement" | "compact">;
  nativeOptions?: readonly NativeOption[];
  onNativeOption?: (id: string, value: OptionValue) => void;
  effort?: { value: Effort; onChange: (effort: Effort) => void };
  /** `native`: the modes are the agent's own session modes (its `mode` option, `permissionModesIn`), so the picker is that option and it is not drawn again. */
  permission?: Omit<Parameters<typeof PermissionPicker>[0], "placement" | "compact"> & { native?: boolean };
  /** Docked under the messages: pickers open upward. */
  docked: boolean;
  /** None: the composer takes no files. */
  attachments?: { files: Attachment[]; onChange: (files: Attachment[]) => void };
  /** None: `/` and `@` are plain text. */
  suggestions?: ComposerSuggestions;
  /** The scroll view it floats over (iOS 26: its bottom edge effect takes the composer's shape). */
  scrollEdge?: ViewRef;
  /** What stands on the composer's top edge: `TrayCard`s, stacked in their order here (`tray.tsx`). */
  tray?: JSX.Element;
}) {
  // Space: 0 until laid out, when the nearest room's class (a Region's, else the window's) stands in, never the input.
  const width = signal(0);
  const room = roomCompact();
  // A boolean, so a resize (the sidebar's edge dragged, the window resized) wakes what reads it only as it crosses the line,
  // not on every layout.
  const compact = computed(() => (width() ? width() < ownWidths.composer : room()));
  // A popover at the caret for a pointer with room; for a finger, a band of the card with rows to tap.
  const floatingList = () => !direct() && !compact();
  const placement = () => (props.docked ? "top" : "bottom");
  const nativeChoice = (category: string) => props.nativeOptions?.find((option): option is NativeChoice =>
    option.category === category && option.kind === "choice" && option.choices.length > 1 && option.choices.some((choice) => choice.id === option.value));
  const nativeMode = () => (props.permission?.native ? undefined : nativeChoice("mode"));
  const nativeEffort = () => {
    const option = nativeChoice("thought_level");
    if (option && !props.effort && option.choices.every(({ group }) => group === option.choices[0].group)) {
      return { option, onChange: (value: string) => props.onNativeOption?.(option.id, value) };
    }
  };
  const reasoning = computed(nativeEffort);
  const moreControls = computed(() => props.nativeOptions?.filter((option) =>
    option.id !== nativeMode()?.id && !(props.permission?.native && option.category === "mode") && option.id !== reasoning()?.option.id && (option.kind === "switch" || option.choices.length > 1)) ?? []);
  const restoreFocus = () => { if (hardwareKeyboard()) focusAtEnd(); };

  const files = () => props.attachments?.files ?? [];
  // Attachments coming and going glide the card's height.
  const setFiles = (next: Attachment[]) => glide(() => props.attachments?.onChange(next));
  const attach = (added: Attachment[]) => added.length && setFiles([...files(), ...added]);
  // A boolean, so a keystroke wakes only what reads the text itself.
  const empty = computed(() => !props.draft.trim() && !files().length);
  /** Sends what is typed, if anything may go; says whether it went. */
  // Input axis: with a finger on the soft keyboard, what is sent puts the keyboard away so the reply shows, as ChatGPT's
  // and Claude's phone apps do; a hardware keyboard's text keeps the focus for the next prompt.
  const send = (intent: SendIntent = "send") => {
    if (empty() || props.disabled) return false;
    props.onSend(intent);
    if (coarse() && !hardwareKeyboard()) field.blur();
    return true;
  };
  const sendOther = () => send(props.busy ? otherIntent() : "send");
  const { stopping, stop } = holdStop(() => props.busy, () => props.onStop);

  const dictation = createDictation({
    text: () => props.draft,
    target: () => props.session ?? { key: "", write: props.onDraft },
  });
  const field = createField(
    {
      get session() { return props.session?.key; },
      get draft() { return props.draft; },
      onDraft: (text) => props.onDraft(text),
      get suggestions() { return props.suggestions; },
      send,
      sendOther,
      provisional: dictation.provisional,
      // A terminal pastes text alone.
      paste: (pasted, tooLarge) => props.attachments && !cells && (pasted.length || tooLarge.length) && void acceptFiles(files().length, pasted, tooLarge).then(attach),
    },
    cells,
  );
  let card: ViewRef | undefined;
  const focused = signal(false);
  // In use: its text has the focus, or had it until a press within the composer (a chip, the attach menu) took it, or
  // a sheet the composer opened (a picker's, the attach menu's) is open. The text may keep the focus under the sheet
  // and lose it long after the press (Android's, when a finger lands on the sheet), or the keyboard go down meanwhile:
  // neither ends the use while the sheet is open, so the card never folds back into the pill under its own sheet,
  // which would go with the picker that holds it. Closed, the card stays until the next focus change ends its use.
  // An open sheet does not grow the pill by itself (`expanded`): the pill's attach menu stays over a pill (attach is the
  // same view in both shapes, so a change of shape would move its button, not close its sheet). The card's chips are
  // unmounted in the pill rather than kept mounted and hidden (`display: none`, React's Activity): nsh hides a sheet whose owner is `display: none`, and assistive technologies
  // still list the hidden views.
  let pressedAt = Number.NEGATIVE_INFINITY;
  let editingAtPress = false;
  const engaged = signal(false);
  const pressedJustNow = () => Date.now() - pressedAt < pressReach;
  const sheets = signal(0);
  const attaching = signal(false);
  const stillInUse = () => pressedJustNow() || untracked(sheets) > 0 || untracked(attaching);
  // Input axis: with a finger and no hardware keyboard, taking the focus raises the soft keyboard over the thread, so the
  // text takes it only when asked: a press on the composer, the app's request (`focusAtEnd`, which `lib/focus` calls),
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
  const onBlur = () => (focused.set(false), engaged.set(stillInUse()), composerFocused(false));
  // A soft keyboard put away (Android's Back) leaves the text focused but the composer done with, as a messenger's is;
  // raised again by a tap on the text, it is in use again.
  effect(() => {
    const up = keyboardFrame().height > 0;
    untracked(() => focused() && !hardwareKeyboard() && engaged.set(up || stillInUse()));
  });
  const expanded = computed(() => !compact() || engaged() || !empty() || field.showsList() || dictation.listening());
  const shape = computed((): keyof typeof places => (expanded() ? "card" : "pill"));
  const focusField = () => {
    askedAt = Date.now();
    field.focus();
  };
  const focusAtEnd = () => {
    focusField();
    field.placeCaret("end");
  };
  cleanup(registerComposer({ focus: focusAtEnd }));
  let mounted = true;
  cleanup(() => { mounted = false; });
  let restoreAttachmentFocus = false;
  const attachmentActive = (active: boolean) => {
    if (!mounted || untracked(attaching) === active) return;
    // A press can blur the editor before the attachment control opens.
    if (active) restoreAttachmentFocus = (untracked(focused) && untracked(engaged)) || (pressedJustNow() && editingAtPress);
    attaching.set(active);
    if (!active && restoreAttachmentFocus) focusField();
  };

  const history = promptRecall({
    history: () => props.history,
    older: () => props.loadEarlierPrompts?.() ?? Promise.resolve(),
    draft: () => props.draft,
    show: (text, caret) => (field.setText(text), props.onDraft(text), field.placeCaret(caret)),
  });
  cleanup(history.cancel);
  effect(() => { if (!focused()) history.cancel(); });
  // App chords work over the rich editor while it has focus; a terminal's field lets them by.
  effect(() => {
    if (focused() && !cells) return overComposer();
  });
  // Bound while the text area has focus. While a tool call awaits approval its keys (Mod+Return allows, Escape denies)
  // win and these stand aside; while a list shows, Escape and Up/Down are the list's. History is read as a boolean so
  // a new array does not rebind the keys.
  const recallable = computed(() => !!props.history?.length || !!props.loadEarlierPrompts);
  // The keymap's own bindings follow what they bind, never the text: each change of the keymap rebuilds the platform's
  // shortcuts whole (`overComposer`, `upstream/composer-chords.ts`), so a keystroke must not rebind them.
  const stops = computed(() => !!props.busy && !!props.onStop && !field.listing());
  effect(() => {
    if (!focused()) return;
    // The text area would keep Escape from the approval's binding.
    if (approvalPending()) return keymap.bind(approvalKeys.deny, denyPending, { when: "always", overFocused: true });
    // One change of the keymap for both.
    return keymap.bind({ "mod+enter": () => send(), ...(stops() ? { escape: stop } : {}) }, { when: "always", overFocused: true });
  });
  // Up and Down capture only at the text's edges, so they follow the caret: read as booleans, a keystroke inside the text
  // changes neither.
  const atStart = computed(() => field.atStart());
  const atEnd = computed(() => field.atEnd());
  const walking = computed(() => history.walking() !== undefined);
  const recalls = computed(() => focused() && !files().length && recallable() && !field.listing());
  effect(() => {
    if (!recalls()) return;
    const unbind: (() => void)[] = [];
    if (atStart()) unbind.push(field.bindKey("up", () => history.recall(-1)));
    if (atEnd() && walking()) unbind.push(field.bindKey("down", () => history.recall(1)));
    return () => unbind.forEach((off) => off());
  });

  // The growth glides on a spring rather than jumping. It is a layout animation of the card: every frame inside it moves
  // on it (the text, attach and the end's controls, which stay the same views: `places`), and it carries into the
  // transcript it resizes, so it lands at once where a glide would (`glides`): under reduced motion, while a
  // conversation streams (the growing rows would spring with it), and for the keyboard's change.
  let was = untracked(shape);
  effect(() => {
    const now = shape();
    if (now === was) return;
    was = now;
    if (glides()) card?.animateLayout(grow);
  });
  // One radius for pill and card (`pill.radius`, half a control and the band round it): the pill's ends become the card's
  // corners, and attach, mic and Send keep their places against the bottom edge, so growing is the height alone. A
  // round control in a corner shares its curve's centre (nsh's guides, "Nested surfaces should read as concentric
  // shapes"), and the text takes the band and the icon's padding on its leading and top edges, starting over the ink of
  // attach below it. The tokens follow the input, so a pointer's denser card is as concentric as a finger's.
  // Space axis: the shared pill radius only where there is a pill to grow from (a compact room). A wide room's card never
  // was a pill, so it is one of the OS's surfaces, with their corner (`radius-pane`: 12 on macOS, 8 on Windows, Linux's).
  const corner = (): keyof typeof cornerTokens => (compact() ? "pill" : "pane");
  const radius = () => token(cornerTokens[corner()]);
  // The grid's band (`--pill-inset`) is round both shapes, so the card's text stands in from it by the rest of `pill.text`
  // on its leading, trailing and top edges, and a band over the controls under it; the pill's text keeps a little air
  // from attach and the end's controls (`places.pill.text`).
  const textInset = () => {
    if (shape() === "pill") return {};
    const over = pill.text - pill.inset;
    return { paddingLeft: over, paddingRight: over, paddingTop: over, paddingBottom: pill.inset };
  };
  // One line in a compact room (the pill holds none: it rests only while empty), two in a wide one. The text area keeps
  // its bounds through pill and card: on Android a RichEditor whose bounds change while it takes the focus loses it.
  const textArea = () => `${compact() ? "min-h-6" : "min-h-12"} ${short() ? "max-h-28" : "max-h-52"}`;

  // Content/state: listening says so where the words will land, as the phones' assistants do. Each is one short line: the
  // pill's field on a phone is about 190 points across, and a placeholder that wraps there reads as text, not a hint.
  const placeholder = () => {
    if (dictation.listening()) return placeholders.listening;
    if (!props.busy) return placeholders.idle;
    return followUp() === "queue" ? placeholders.queue : placeholders.steer;
  };
  // Content/state: with nothing to send and no turn to stop, the mic takes Send's slot, as ChatGPT's, Claude's and
  // Codex's apps have it; the first word or image brings Send into the slot (the swap fades and grows in place over
  // `durations.quick`, at once under reduced motion: `Face`) and the mic beside it, to add to the text by voice. While
  // dictation listens, Stop dictating stands in the mic's place and Send in its slot sends at once what was heard.
  // Send never gives way: the chips beside it truncate first.
  const micInSlot = () => !dictation.listening() && empty() && !(props.busy && props.onStop) && dictation.available();
  const sendNow = () => (dictation.listening() ? dictation.finish(() => send() && feedback.sent()) : send() && feedback.sent());
  // The slot's face it opened with is simply there: only a swap moves.
  const opened = untracked(micInSlot);
  let swapped = false;
  const swap = () => untracked(() => (swapped ||= micInSlot() !== opened));
  // Made once: the pill and the card move this same row (`places`).
  const ending = (
    <View class={`${places[shape()].ending} ms-1 flex-row items-center gap-1`}>
      <If when={dictation.listening()} else={<If when={!micInSlot()}><DictationButton dictation={dictation} /></If>}>
        <StopDictation dictation={dictation} />
      </If>
      <RoundSlot>
        <If
          when={micInSlot()}
          else={
            <Face swapped={swap()}>
              <SendControls busy={props.busy} empty={empty()} disabled={props.disabled} stoppable={!!props.onStop && !dictation.listening()} stopping={stopping()} onStop={stop} onSend={sendNow} />
            </Face>
          }
        >
          <Face swapped={swap()}>
            <DictationButton dictation={dictation} />
          </Face>
        </If>
      </RoundSlot>
    </View>
  );
  // The tray is made of the composer's material. With room its sides stand inside the composer's corners and its top
  // keeps a pane's radius; narrow, it wraps the composer, its width and radius (`tray.tsx`).
  const kind = () => (props.docked ? "bar" : "card");
  return (
    <View>
      <ComposerTray kind={kind()} radius={radius()} compact={compact()}>{props.tray}</ComposerTray>
      <Surface
        kind={kind()}
        ref={(node) => (card = node)}
        onLayout={({ bounds }) => width.set(bounds.size.width)}
        edge={focused() && !coarse() ? "border-foreground/25" : undefined}
        scrollEdge={props.scrollEdge && { scrollView: props.scrollEdge, edge: "bottom" }}
        // The focus edge eases in; reduced motion (Settings) snaps it.
        class={`overflow-hidden transition-colors ${paced.morph} motion-reduce:transition-none`}
        style={{ borderRadius: radius(), borderCurve: "continuous" }}
      >
        <SheetHost.Provider value={(open) => sheets.update((count) => count + (open ? 1 : -1))}>
          <View onTouchStartCapture={() => {
            pressedAt = Date.now();
            editingAtPress = focused() && engaged();
          }}>
            {/* Floating at the caret with a pointer and room; narrow, part of the card: over the text when docked, under it in a draft. */}
            <If when={field.showsList() && floatingList()}>
              <Overlay anchor={field.listAnchor() ?? card} placement={placement()} align="start" offset={overlay.snug} margin={overlay.margin} class="w-(--completion-width)">
                {field.list(true)}
              </Overlay>
            </If>
            <If when={field.showsList() && !floatingList() && props.docked}>{field.list(false)}</If>
            <AttachmentStrip files={files()} onRemove={(index) => setFiles(files().filter((_, at) => at !== index))} />
            {/* One grid in both shapes, whose parts change places (`places`): the text area, attach and the end's controls stay
                the same views, so the text keeps the focus and the card's layout animation moves them all. */}
            <View class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center p-(--pill-inset)">
              <View class={places[shape()].attach}>
                <If when={props.attachments}>
                  <View class="me-1">
                    <AttachButton count={files().length} onAttach={attach} onActiveChange={attachmentActive} />
                  </View>
                </If>
              </View>
              {/* The padding around the text is the text area's too: a press there focuses it, as a messenger's whole pill does. */}
              <View class={places[shape()].text} style={textInset()} focusable={false} onPress={() => field.focus()}>
                <field.TextArea placeholder={placeholder()} onFocus={onFocus} onBlur={onBlur} class={textArea()} />
              </View>
              {/* The card's chips come in with it, at their places (nsh lays an inserted view out where it ends), and fade in a
                  beat after the height starts; they go at once as it folds (nsh animates no removal in a scoped layout animation). */}
              <If when={expanded()}>
                <Appearing class={`${places.card.chips} min-w-0 flex-row items-center gap-1`}>
                  <ModelPicker
                    catalog={props.model.catalog}
                    agent={props.model.agent}
                    model={props.model.model}
                    lockedAgent={props.model.lockedAgent}
                    onChange={props.model.onChange}
                    agentIssues={props.model.agentIssues}
                    loadModels={props.model.loadModels}
                    placement={placement()}
                    compact={compact()}
                    effort={props.effort}
                    nativeEffort={reasoning()}
                    onClose={focusAtEnd}
                  />
                  <If when={props.permission}>
                    {(permission) => <PermissionPicker modes={permission().modes} value={permission().value} onChange={permission().onChange} placement={placement()} compact={compact()} />}
                  </If>
                  <If when={moreControls().length}>
                    <NativeOptions options={moreControls()} compact={compact()} onChange={props.onNativeOption} placement={placement()} onClose={restoreFocus} />
                  </If>
                  <If when={nativeMode()}>
                    {(mode) => <NativeChoicePicker option={mode()} onChange={(value) => props.onNativeOption?.(mode().id, value)} placement={placement()} onClose={restoreFocus} />}
                  </If>
                </Appearing>
              </If>
              {ending}
            </View>
            <If when={field.showsList() && !floatingList() && !props.docked}>{field.list(false)}</If>
          </View>
        </SheetHost.Provider>
      </Surface>
    </View>
  );
}

/** The card's chips, which come in as the pill grows: they fade in a beat after the height starts moving. */
function Appearing(props: { class: string; children: JSX.Element }) {
  const motion = createMotion({ enter: "fadeIn", delay: durations.beat });
  return (
    <View class={props.class} style={motion.style}>
      {props.children}
    </View>
  );
}


function NativeChoicePicker(props: { option: NativeChoice; onChange: (id: string) => void; placement: "top" | "bottom"; onClose: () => void }) {
  const selected = () => props.option.choices.find(({ id }) => id === props.option.value)?.label ?? props.option.value;
  return (
    <Picker
      title={props.option.label}
      accessibilityLabel={props.option.label}
      trigger={(show) => <MenuTrigger onPress={show} class="max-w-32" label={selected()} accessibilityLabel={`${props.option.label}: ${selected()}`} chevron />}
      choices={props.option.choices}
      value={props.option.value}
      onChange={props.onChange}
      placement={props.placement}
      onClose={props.onClose}
    />
  );
}

function NativeOptions(props: { options: readonly NativeOption[]; compact: boolean; onChange?: (id: string, value: OptionValue) => void; placement: "top" | "bottom"; onClose: () => void }) {
  const open = signal(false);
  const title = () => props.options.length === 1 ? props.options[0].label : "Harness controls";
  return (
    <PickerPanel
      open={open()}
      onOpenChange={open.set}
      onClose={props.onClose}
      trigger={(show) => <MenuTrigger onPress={show} label={props.compact ? undefined : props.options.length === 1 ? title() : "Controls"} icon={props.compact ? icon.options : undefined} accessibilityLabel={title()} chevron={!props.compact} />}
      accessibilityLabel={title()}
      title={title()}
      placement={props.placement}
    >
      {() => <Each of={props.options} key={(option) => option.id}>{(option) => {
        const toggle = () => {
          const field = option();
          return field.kind === "switch" ? field : undefined;
        };
        const choices = () => {
          const field = option();
          return field.kind === "choice" ? field.choices : [];
        };
        return (
          <If when={toggle()} else={
            <ChoiceSection label={option().label}>
              <Each of={choices()} key={(choice) => choice.id}>{(choice) => (
                <ChoiceRow
                  choice={{ ...choice(), label: choice().group ? `${choice().group} · ${choice().label}` : choice().label }}
                  checked={choice().id === option().value}
                  onPress={() => props.onChange?.(option().id, choice().id)}
                />
              )}</Each>
            </ChoiceSection>
          }>
            {(field) => (
              <View class="min-h-11 flex-row items-center gap-3 px-3 py-2">
                <View class="min-w-0 flex-1 gap-0.5">
                  <Text class="text-sm text-foreground">{field().label}</Text>
                  <If when={field().detail}>{(detail) => <Text class="text-xs text-muted-foreground">{detail()}</Text>}</If>
                </View>
                <ToggleSwitch label={field().label} checked={field().value} onChange={(value) => props.onChange?.(field().id, value)} />
              </View>
            )}
          </If>
        );
      }}</Each>}
    </PickerPanel>
  );
}
