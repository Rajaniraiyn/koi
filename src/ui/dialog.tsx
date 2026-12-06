import { keyboardFrame, token, type ViewStyle } from "nsh";
import { AlertDialog, Dialog as Base } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";

/** With the software keyboard up, the dialog rests just above it rather than centered behind it. */
const aboveKeyboard = (): ViewStyle => {
  const keyboard = keyboardFrame().height;
  return keyboard ? { marginBottom: keyboard + token("pane-inset") } : {};
};

export const Dialog = (props: { open: boolean; onClose: () => void; class?: string; style?: ViewStyle; accessibilityLabel?: string; children: JSX.Element }) => (
  <Base
    open={props.open}
    onOpenChange={({ open }) => !open && props.onClose()}
    presentation="formSheet"
    animation="none"
    backdropClass="bg-scrim"
    accessibilityLabel={props.accessibilityLabel}
    style={{ ...props.style, ...aboveKeyboard() }}
    class={props.class ?? "m-auto w-full max-w-sm shrink gap-3 rounded-(--radius) border border-border bg-popover p-5 shadow-2xl"}
  >
    {props.children}
  </Base>
);

export async function confirm(title: string, action: string, description?: string) {
  const { action: chosen } = await AlertDialog.show({ title, description, actions: [{ id: "cancel", label: "Cancel", role: "cancel" }, { id: "ok", label: action, role: "destructive" }] });
  return chosen === "ok";
}
