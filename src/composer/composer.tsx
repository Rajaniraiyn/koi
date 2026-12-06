// The prompt box: a card with the text area (`editor.tsx`), model and permission pickers, attach and dictation buttons, and send or stop.
// Owns its keys in sessions and drafts alike: Mod+L focuses, Escape stops a running turn, Up/Down walk the prompt history while no images wait.
import { cleanup, computed, effect, keymap, Overlay, signal, token, View, type ViewRef } from "nsh";
import { composerFocused, registerComposer } from "../app/focus";
import { followUp } from "../settings/preferences";
import { approvalKeys, approvalPending, denyPending } from "../conversation/approval";
import { overComposer } from "../ui/app-keys";
import { blurs } from "../ui/progressive-blur";
import { terminal, touch, web } from "../lib/platform";
import { AttachButton, AttachmentStrip } from "./attachments";
import { DictationButton } from "./dictation";
import { createField } from "./editor";
import { acceptImages, type ImageAttachment } from "./images";
import { ModelPicker, type ModelPickerProps } from "./model-picker";
import { PermissionPicker } from "./permission-picker";
import { promptRecall } from "./recall";
import { holdStop, otherIntent, SendControls, type SendIntent } from "./send-controls";
import type { ComposerSuggestions } from "./completions";

/** Card width in points under which the footer is compact. */
const compactWidth = 480;
/** Browsers keep Mod+L for the address bar. */
const focusKey = web ? "alt+l" : "mod+l";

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
}) {
  // 0 until laid out; a touch screen starts compact.
  const width = signal(0);
  const compact = () => (width() ? width() < compactWidth : touch);
  const floatingList = () => !touch && !compact();
  const placement = () => (props.docked ? "top" : "bottom");

  const images = () => props.attachments?.images ?? [];
  const attach = (added: ImageAttachment[]) => added.length && props.attachments?.onChange([...images(), ...added]);
  const empty = () => !props.draft.trim() && !images().length;
  const send = (intent: SendIntent = "send") => !empty() && !props.disabled && props.onSend(intent);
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
      paste: (files, tooLarge) => props.attachments && !terminal && (files.length || tooLarge.length) && void acceptImages(images().length, files, tooLarge).then(attach),
    },
    terminal,
  );
  let card: ViewRef | undefined;
  const focused = signal(false);
  const focusAtEnd = () => {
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
    if (focused() && !terminal) return overComposer();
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
      {/* Floating at the caret with a pointer and room; narrow, part of the card: over the text when docked, under it in a draft. */}
      <If when={field.showsList() && floatingList()}>
        <Overlay anchor={field.listAnchor() ?? card} placement={placement()} align="start" offset={4} margin={8} style={{ width: token("completion-width") }}>
          {field.list(true)}
        </Overlay>
      </If>
      <If when={field.showsList() && !floatingList() && props.docked}>{field.list(false)}</If>
      <AttachmentStrip images={images()} onRemove={(index) => props.attachments?.onChange(images().filter((_, at) => at !== index))} />
      <View class="px-4 pt-3.5 pb-2">{field.view({ placeholder: placeholder(), onFocus: () => (focused.set(true), composerFocused(true)), onBlur: () => (focused.set(false), composerFocused(false)) })}</View>
      <If when={field.showsList() && !floatingList() && !props.docked}>{field.list(false)}</If>
      <View class="flex-row items-center gap-1 px-2 pb-2">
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
        <If when={props.attachments}>
          <AttachButton count={images().length} onAttach={attach} />
        </If>
        <DictationButton text={props.draft} onText={props.onDraft} />
        <SendControls busy={props.busy} empty={empty()} disabled={props.disabled} stoppable={!!props.onStop} stopping={stopping()} onStop={stop} onSend={() => send()} />
      </View>
    </View>
  );
}
