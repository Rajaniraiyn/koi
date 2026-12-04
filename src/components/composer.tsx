// The prompt box: one card holding a text area that grows with what is typed,
// and under it a row with the model and permission pickers and the send (or,
// while the agent works and nothing is typed, stop) button.
import { type InputRef, signal, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "nsh-icon";
import { ArrowUp } from "nsh-icon-lucide";
import { touch } from "../nav";
import { Tip } from "../ui/icon-button";
import { ModelPicker, type ModelPickerProps } from "./model-picker";
import { PermissionPicker } from "./permission-picker";

/** The text area: two lines at first, growing to this, then scrolling. */
const lines = { min: 48, max: 208 };

export function Composer(props: {
  draft: string;
  onDraft: (text: string) => void;
  onSend: () => void;
  onStop: () => void;
  busy: boolean;
  /** The session's model picker. */
  model: Omit<ModelPickerProps, "placement">;
  /** The session's permission mode picker, next to the model picker. */
  permission?: Omit<Parameters<typeof PermissionPicker>[0], "placement">;
  /** Docked under the messages: the model picker opens upward. */
  docked: boolean;
  /** The text area, for the conversation's shortcuts (focus, history). */
  inputRef?: (input: InputRef) => void;
  onFocusChange?: (focused: boolean) => void;
}) {
  const height = signal(lines.min);
  const empty = () => !props.draft.trim();
  return (
    <View class="rounded-2xl border border-border bg-card shadow-sm">
      <View class="px-4 pt-3.5 pb-2">
        <Input
          ref={props.inputRef}
          value={props.draft}
          onChange={({ value }) => props.onDraft(value)}
          onSubmit={props.onSend}
          onFocus={() => props.onFocusChange?.(true)}
          onBlur={() => props.onFocusChange?.(false)}
          multiline
          submitBehavior={touch ? "newline" : "submit"}
          onContentSizeChange={({ size }) => height.set(Math.min(lines.max, Math.max(lines.min, size.height)))}
          placeholder={props.busy ? "Ask for follow-up changes" : "Ask anything"}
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
        {/* While the agent works, Stop stays; a typed prompt can still be sent, and steers the running turn. */}
        <View class="flex-row items-center gap-1.5">
          <If when={props.busy}>
            <Button accessibilityLabel="Stop" onPress={props.onStop} tooltip={<Tip label="Stop" shortcut="escape" />} class="size-8 items-center justify-center rounded-full bg-foreground hover:opacity-90 active:opacity-75">
              <View class="size-2.5 rounded-xs bg-background" />
            </Button>
          </If>
          <If when={!props.busy || !empty()}>
            <Button accessibilityLabel="Send" disabled={empty()} onPress={props.onSend} tooltip={<Tip label="Send" shortcut="enter" />} class="size-8 items-center justify-center rounded-full bg-primary hover:opacity-90 active:opacity-75 disabled:bg-selected">
              <Icon icon={ArrowUp} size={16} class={empty() ? "text-muted-foreground" : "text-primary-foreground"} />
            </Button>
          </If>
        </View>
      </View>
    </View>
  );
}
