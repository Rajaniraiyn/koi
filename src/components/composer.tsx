// The prompt box, as T3 Code's: one card holding a text area that grows with
// what is typed, and under it a row with the model and permission pickers and
// the send (or, while the agent works and nothing is typed, stop) button. On a
// keyboard Return sends and Shift+Return breaks the line, or the other way
// round as Settings says; Mod+Return always sends. Touch keyboards' Return
// breaks the line. While the agent works a prompt steers its turn. Docked over
// the conversation, the card is a translucent material that blurs what scrolls
// under it, where the platform blurs a backdrop (not Linux; not a terminal,
// where nothing floats); elsewhere it is solid.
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
// that takes its place. The keyboard's focus in
// the text area draws the card's border in the theme's ring color.
import { cleanup, effect, type InputRef, keymap, platform, signal, Text, token, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "nsh-icon";
import { ArrowUp } from "nsh-icon-lucide";
import { composerFocused, registerComposer, takeFocusOnShow } from "../focus";
import { touch } from "../nav";
import { sendKey } from "../settings";
import { focusRing } from "../ui/focus-ring";
import { Tip } from "../ui/icon-button";
import { blurs } from "../ui/progressive-blur";
import { iconSize } from "../ui/scale";
import { acceptImages, type ImageAttachment } from "../attachments";
import { type Host, imageLimits } from "../host";
import { Spinner } from "../ui/spinner";
import { AttachButton, AttachmentStrip } from "./attachments";
import { DictationButton } from "./dictation";
import { ModelPicker, type ModelPickerProps } from "./model-picker";
import { PermissionPicker } from "./permission-picker";
import { approvalKeys, approvalPending, denyPending } from "./tool";

/** The text area: two lines at first, growing to this, then scrolling. */
const lines = { min: 48, max: 208 };
/** The card's width, in points, under which its footer is compact (T3 Code's is 620, with more controls in it). */
const compactWidth = 480;
/** How long a pressed Stop holds while the turn goes on, before it can be pressed again (T3 Code's pending stop). */
const stopGrace = 5000;
/** Focuses the composer: Mod+L, or on the web (whose browser keeps Mod+L for its address bar) Alt+L, as `keys` does. */
export const focusKey = platform.os === "web" ? "alt+l" : "mod+l";

export function Composer(props: {
  draft: string;
  onDraft: (text: string) => void;
  onSend: () => void;
  /** Stops the running turn (Stop, Escape); none: nothing to stop (a draft). */
  onStop?: () => void;
  /** The agent works: a prompt steers its turn. */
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
}) {
  const height = signal(lines.min);
  /** The card's width; 0 until it is laid out, when a touch screen starts compact. */
  const width = signal(0);
  const compact = () => (width() ? width() < compactWidth : touch);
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
  const send = () => !empty() && !props.disabled && props.onSend();
  const attach = (added: ImageAttachment[]) => {
    if (added.length) props.attachments?.onChange([...images(), ...added]);
  };

  let input: InputRef | undefined;
  const focused = signal(false);
  /** The caret (or selection), as the text area last reported it; at the end at first. */
  const caret = signal({ start: props.draft.length, end: props.draft.length });
  const placeCaret = (at: number) => {
    input?.setSelection(at);
    caret.set({ start: at, end: at });
  };
  /** Focuses the text area with the caret after what is typed (T3 Code's `focusAtEnd`). */
  const focusAtEnd = () => {
    input?.focus();
    placeCaret(props.draft.length);
  };
  cleanup(registerComposer({ focus: focusAtEnd }));
  keymap.bind(focusKey, focusAtEnd, { when: "always" });
  /** On desktops it takes the focus as it shows; on touch screens only when asked (a phone's New session). */
  const autoFocus = takeFocusOnShow();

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
    props.onDraft(text);
    // Up leaves the caret at the start, so Up again goes further back; Down at the end.
    placeCaret(step < 0 ? 0 : text.length);
  };
  const caretIn = () => ({ start: Math.min(caret().start, props.draft.length), end: Math.min(caret().end, props.draft.length) });
  const atStart = () => caretIn().start === 0 && caretIn().end === 0;
  const atEnd = () => caretIn().start === props.draft.length && caretIn().end === props.draft.length;

  // Its keys, while the text area has the focus. Mod+Return comes before the text area's own line break. While a
  // tool call waits for approval its keys (Mod+Return allows, Escape denies) are the ones bound: these stand aside.
  effect(() => {
    if (!focused()) return;
    const unbind: (() => void)[] = [];
    if (!approvalPending()) {
      unbind.push(keymap.bind("mod+enter", send, { when: "always", overFocused: true }));
      // Escape stops a running turn; idle, it does nothing (what is typed stays).
      if (props.busy && props.onStop) unbind.push(keymap.bind("escape", stop, { when: "always" }));
    } else {
      // The text area would keep Escape from the approval's binding: deny from here.
      unbind.push(keymap.bind(approvalKeys.deny, denyPending, { when: "always", overFocused: true }));
    }
    if (!images().length && props.history?.length) {
      if (atStart()) unbind.push(keymap.bind("up", () => recall(-1), { when: "always" }));
      if (atEnd() && walking() !== null) unbind.push(keymap.bind("down", () => recall(1), { when: "always" }));
    }
    return () => unbind.forEach((off) => off());
  });

  /** Pasted images attach (as `imageLimits` allows); text pastes as usual. A terminal pastes text alone. */
  const takesImages = () => Boolean(props.attachments) && platform.idiom !== "terminal";
  return (
    <View
      onLayout={({ bounds }) => width.set(bounds.size.width)}
      class={`rounded-(--radius-pane) border shadow-sm ${focused() && !touch ? "border-ring" : "border-border"} ${props.docked && blurs ? "bg-card/80" : "bg-card"}`}
      ios={{ backdropMaterial: "regular" }}
      // Liquid Glass on iOS 26 and macOS 26; elsewhere the blur.
      style={props.docked && blurs ? { backdropFilter: `blur(${token("blur-bar")}px)`, glassEffect: "regular" } : undefined}
    >
      <AttachmentStrip images={images()} onRemove={(index) => props.attachments?.onChange(images().filter((_, at) => at !== index))} />
      <View class="px-4 pt-3.5 pb-2">
        <Input
          ref={(node) => (input = node)}
          value={props.draft}
          onChange={({ value }) => props.onDraft(value)}
          onSelectionChange={caret.set}
          onSubmit={send}
          onFocus={() => (focused.set(true), composerFocused(true))}
          onBlur={() => (focused.set(false), composerFocused(false))}
          autoFocus={autoFocus}
          // AppKit's corrections and smart quotes mangle code; touch keyboards keep theirs.
          autoCorrect={!platform.desktop}
          pasteBehavior={takesImages() ? "report" : "insert"}
          pasteMaxSize={imageLimits.bytes}
          onPaste={({ text, files, tooLarge }) => {
            if (!takesImages()) return;
            if (files.length || tooLarge.length) return void acceptImages(images().length, files, tooLarge).then(attach);
            if (text) input?.insertText(text);
          }}
          multiline
          submitBehavior={touch || sendKey() === "mod+enter" ? "newline" : "submit"}
          onContentSizeChange={({ size }) => height.set(Math.min(lines.max, Math.max(lines.min, size.height)))}
          placeholder={props.busy ? "Steer the agent while it works" : "Ask anything"}
          accessibilityLabel="Prompt"
          class="bg-transparent text-base text-foreground placeholder:text-muted-foreground"
          style={{ height: height() }}
        />
      </View>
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
        {/* While the agent works, Stop stays; a typed prompt can still be sent, and steers the running turn. */}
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
              accessibilityLabel="Send"
              disabled={empty() || props.disabled}
              onPress={send}
              tooltip={<Tip label={props.busy ? "Steer the running turn" : "Send"} shortcut={sendKey()} />}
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

/** What a composer notice offers to do: "Reconnect", "Check again", "Open Settings". */
export type NoticeAction = { label: string; onPress: () => void };
/** A line over the composer: what keeps a prompt from going as it should, and what to do about it. `waiting`: it will go once it can. */
export type Notice = { text: string; tone?: "error" | "waiting"; actions?: NoticeAction[] };

/**
 * The notices over the composer, as T3 Code's banner stack: each its own line, in the order given (the machine's
 * connection first, then what needs the user, so lines never trade places as they come and go); the same text twice
 * shows once.
 */
export function ComposerNotices(props: { notices: readonly (Notice | undefined)[] }) {
  const shown = () => props.notices.filter((notice, at, all): notice is Notice => Boolean(notice) && all.findIndex((other) => other?.text === notice?.text) === at);
  return (
    <If when={shown().length}>
      <View class="gap-0.5">
        <Each of={shown()} key={(notice) => notice.text}>
          {(notice) => <ComposerNotice notice={notice()} />}
        </Each>
      </View>
    </If>
  );
}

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
