// The prompt box, as T3 Code's: one card holding a text area that grows with
// what is typed (`editor.tsx`), and under it a row with the model and permission
// pickers, the attach and dictation buttons, and send or stop (`send-controls`).
// On a keyboard Return sends and Shift+Return breaks the line, or the other way
// round as Settings says; Mod+Return always sends. Touch keyboards' Return
// breaks the line. While the agent works a prompt follows up on its turn as
// Settings says (`followUp`: steering it, or queued for when it ends), and
// Alt+Return (Option+Return) does the other; the placeholder and Send's
// tooltip say which. Docked over the conversation, the card is a translucent
// material that blurs what scrolls under it, where the platform blurs a
// backdrop (not Linux; not a terminal, where nothing floats); elsewhere it is
// solid.
//
// `/` and `@` open lists (`completions.ts`): with a pointer and room, a popover
// at the caret; narrow, a part of the card.
//
// It owns its keys, the same in a session and in a new session's draft: Mod+L
// (Alt+L on the web) focuses it; Escape stops the agent's turn while it works
// (and never clears what is typed); Up at the very start of the text recalls
// the prompts sent before and Down at its very end walks back (`recall.ts`),
// while no images wait. Pasted images attach.
//
// Narrow (a phone, a pane squeezed by panels: the card's own width, not the
// window's), the footer keeps the model's name and shows the permission mode
// as its icon alone, named in its tooltip and to screen readers. The keyboard's
// focus in the text area draws the card's border a step stronger: visible,
// without the accent shouting.
import { cleanup, computed, effect, keymap, Overlay, platform, signal, token, View, type ViewRef } from "nsh";
import { composerFocused, registerComposer } from "../app/focus";
import { followUp } from "../settings/preferences";
import { approvalKeys, approvalPending, denyPending } from "../conversation/approval";
import { overComposer } from "../ui/app-keys";
import { blurs } from "../ui/progressive-blur";
import { terminal, touch } from "../lib/platform";
import { AttachButton, AttachmentStrip } from "./attachments";
import { DictationButton } from "./dictation";
import { createField } from "./editor";
import { acceptImages, type ImageAttachment } from "./images";
import { ModelPicker, type ModelPickerProps } from "./model-picker";
import { PermissionPicker } from "./permission-picker";
import { promptRecall } from "./recall";
import { holdStop, otherIntent, SendControls, type SendIntent } from "./send-controls";
import type { ComposerSuggestions } from "./completions";

/** @deprecated phase 2: import from ./completions, ./notice and ./send-controls */
export { type ComposerSuggestions, suggestionsFor } from "./completions";
/** @deprecated phase 2: import from ./notice */
export { ComposerNotice, connectionNotice, type Notice } from "./notice";
/** @deprecated phase 2: import from ./send-controls */
export type { SendIntent } from "./send-controls";

/** The card's width, in points, under which its footer is compact (T3 Code's is 620, with more controls in it). */
const compactWidth = 480;
/** Focuses the composer: Mod+L, or on the web (whose browser keeps Mod+L for its address bar) Alt+L, as `keys` does. */
export const focusKey = platform.os === "web" ? "alt+l" : "mod+l";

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
  /** Docked under the messages: the pickers open upward. */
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
  const placement = () => (props.docked ? "top" : "bottom");

  const images = () => props.attachments?.images ?? [];
  const attach = (added: ImageAttachment[]) => added.length && props.attachments?.onChange([...images(), ...added]);
  const empty = () => !props.draft.trim() && !images().length;
  const send = (intent: SendIntent = "send") => !empty() && !props.disabled && props.onSend(intent);
  /** Alt+Return: while the agent works, the follow-up Settings does not choose; idle, a send as any. */
  const sendOther = () => send(props.busy ? otherIntent() : "send");
  const { stopping, stop } = holdStop(() => props.busy, () => props.onStop);

  const field = createField(
    {
      get draft() { return props.draft; },
      onDraft: (text) => props.onDraft(text),
      get suggestions() { return props.suggestions; },
      send,
      sendOther,
      // Pasted images attach (as `imageLimits` allows); text pastes as usual. A terminal pastes text alone.
      paste: (files, tooLarge) => props.attachments && !terminal && (files.length || tooLarge.length) && void acceptImages(images().length, files, tooLarge).then(attach),
    },
    terminal,
  );
  let card: ViewRef | undefined;
  const focused = signal(false);
  /** Focuses the text area with the caret after what is typed (T3 Code's `focusAtEnd`). */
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
  // The app's chords, over the rich editor while it has the focus (a terminal's field lets them by).
  effect(() => {
    if (focused() && !terminal) return overComposer();
  });
  // Its keys, while the text area has the focus. Mod+Return comes before the text area's own line break. While a
  // tool call waits for approval its keys (Mod+Return allows, Escape denies) are the ones bound: these stand aside.
  // While `/` or `@` lists, Escape closes the list and Up and Down move in it. Read once, a new history array (as the
  // conversation's prompts change) does not rebind the keys.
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
      {/* With a pointer and room, the list floats at the caret over the conversation, as a desktop's completions do:
          above it under the conversation, below it in a draft, on the other side when that one has no room. Narrow
          (a phone, a squeezed pane), it is part of the card: rows over the text, so over a touch keyboard, growing the
          card upward; a draft's, which sits higher, under the text. */}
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
