// The prompt box, as T3 Code's: one card holding a text area that grows with
// what is typed, and under it a row with the model and permission pickers and
// the send (or, while the agent works and nothing is typed, stop) button. On a
// keyboard Return sends and Shift+Return breaks the line, or the other way
// round as Settings says; Mod+Return always sends. Touch keyboards' Return
// breaks the line. While the agent works a prompt steers its turn. Docked over
// the conversation, the card is a translucent material that blurs what scrolls
// under it, where the platform blurs a backdrop (not Linux; not a terminal,
// where nothing floats); elsewhere it is solid.
import { cleanup, type InputRef, keymap, signal, token, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "nsh-icon";
import { ArrowUp } from "nsh-icon-lucide";
import { touch } from "../nav";
import { sendKey } from "../settings";
import { Tip } from "../ui/icon-button";
import { blurs } from "../ui/progressive-blur";
import { iconSize } from "../ui/scale";
import type { ImageAttachment } from "../attachments";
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
      class={`rounded-2xl border border-border shadow-sm ${props.docked && blurs ? "bg-card/80" : "bg-card"}`}
      ios={{ backdropMaterial: "regular" }}
      style={props.docked && blurs ? { backdropFilter: `blur(${token("blur-bar")}px)` } : undefined}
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
