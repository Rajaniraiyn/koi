// The prompt box, as T3 Code's: one card holding a text area that grows with
// what is typed, and under it a row with the model and permission pickers and
// the send (or, while the agent works and nothing is typed, stop) button. On a
// keyboard Return sends and Shift+Return breaks the line, or the other way
// round as Settings says; Mod+Return always sends. Touch keyboards' Return
// breaks the line. While the agent works a prompt steers its turn. Docked over
// the conversation, the card is a translucent material that blurs what scrolls
// under it, where the platform blurs a backdrop (not Linux; not a terminal,
// where nothing floats); elsewhere it is solid.
import { cleanup, type InputRef, keymap, signal, Text, token, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "nsh-icon";
import { ArrowUp } from "nsh-icon-lucide";
import { touch } from "../nav";
import { sendKey } from "../settings";
import { Tip } from "../ui/icon-button";
import { blurs } from "../ui/progressive-blur";
import { iconSize } from "../ui/scale";
import type { ImageAttachment } from "../attachments";
import type { Host } from "../host";
import { Spinner } from "../ui/spinner";
import { AttachButton, AttachmentStrip } from "./attachments";
import { DictationButton } from "./dictation";
import { ModelPicker, type ModelPickerProps } from "./model-picker";
import { PermissionPicker } from "./permission-picker";

/** The text area: two lines at first, growing to this, then scrolling. */
const lines = { min: 48, max: 208 };

export function Composer(props: {
  draft: string;
  onDraft: (text: string) => void;
  onSend: () => void;
  /** Stops the running turn; none: nothing to stop (a draft). */
  onStop?: () => void;
  /** The agent works: a prompt steers its turn. */
  busy: boolean;
  /** Sending is not possible now (a draft being made into a session). */
  disabled?: boolean;
  /** The session's model picker. */
  model: Omit<ModelPickerProps, "placement">;
  /** The session's permission mode picker, next to the model picker. */
  permission?: Omit<Parameters<typeof PermissionPicker>[0], "placement">;
  /** Docked under the messages: the model picker opens upward. */
  docked: boolean;
  /** The text area, for the conversation's shortcuts (focus, history). */
  inputRef?: (input: InputRef) => void;
  onFocusChange?: (focused: boolean) => void;
  /** The images going with the next prompt (none: the composer takes no images). */
  attachments?: { images: ImageAttachment[]; onChange: (images: ImageAttachment[]) => void };
}) {
  const height = signal(lines.min);
  const images = () => props.attachments?.images ?? [];
  const empty = () => !props.draft.trim() && !images().length;
  const send = () => !empty() && !props.disabled && props.onSend();
  /** Mod+Return, while the text area has the focus. */
  let unbindSend: (() => void) | undefined;
  cleanup(() => unbindSend?.());
  return (
    <View
      class={`rounded-(--radius-pane) border border-border shadow-sm ${props.docked && blurs ? "bg-card/80" : "bg-card"}`}
      ios={{ backdropMaterial: "regular" }}
      // Liquid Glass on iOS 26 and macOS 26; elsewhere the blur.
      style={props.docked && blurs ? { backdropFilter: `blur(${token("blur-bar")}px)`, glassEffect: "regular" } : undefined}
    >
      <AttachmentStrip images={images()} onRemove={(index) => props.attachments?.onChange(images().filter((_, at) => at !== index))} />
      <View class="px-4 pt-3.5 pb-2">
        <Input
          ref={props.inputRef}
          value={props.draft}
          onChange={({ value }) => props.onDraft(value)}
          onSubmit={send}
          onFocus={() => {
            unbindSend = keymap.bind("mod+enter", send, { when: "always", overFocused: true });
            props.onFocusChange?.(true);
          }}
          onBlur={() => {
            unbindSend?.();
            props.onFocusChange?.(false);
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
        />
        <If when={props.permission}>{(permission) => <PermissionPicker modes={permission().modes} value={permission().value} onChange={permission().onChange} placement={props.docked ? "top" : "bottom"} />}</If>
        <View class="flex-1" />
        <If when={props.attachments}>
          {(attachments) => <AttachButton count={images().length} onAttach={(added) => attachments().onChange([...images(), ...added])} />}
        </If>
        <DictationButton text={props.draft} onText={props.onDraft} />
        {/* While the agent works, Stop stays; a typed prompt can still be sent, and steers the running turn. */}
        <View class="flex-row items-center gap-1.5">
          <If when={props.busy && props.onStop}>
            <Button accessibilityLabel="Stop" onPress={() => props.onStop?.()} tooltip={<Tip label="Stop" shortcut="escape" />} class="size-8 items-center justify-center rounded-full bg-foreground hover:opacity-90 active:opacity-75">
              <View class="size-2.5 rounded-xs bg-background" />
            </Button>
          </If>
          <If when={!props.busy || !empty()}>
            <Button
              accessibilityLabel="Send"
              disabled={empty() || props.disabled}
              onPress={send}
              tooltip={<Tip label={props.busy ? "Steer the running turn" : "Send"} shortcut={sendKey()} />}
              class="size-8 items-center justify-center rounded-full bg-primary hover:opacity-90 active:opacity-75 disabled:bg-selected"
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
            <Button accessibilityLabel={action().label} onPress={action().onPress} class="rounded-(--radius-control) hover:opacity-80 active:opacity-60">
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
