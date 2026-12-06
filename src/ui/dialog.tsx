// Dialogs. `Dialog`: a panel over the theme's scrim, shown and hidden at once
// (iOS and Android sheets come in the system's way); every dialog of the app is
// this one. `confirm`: asks before a destructive action, in the system's alert.
import { type ViewStyle } from "nsh";
import { AlertDialog, Dialog as Base } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";

export const Dialog = (props: { open: boolean; onClose: () => void; class?: string; style?: ViewStyle; accessibilityLabel?: string; children: JSX.Element }) => (
  <Base
    open={props.open}
    onOpenChange={({ open }) => !open && props.onClose()}
    presentation="formSheet"
    animation="none"
    backdropClass="bg-scrim"
    accessibilityLabel={props.accessibilityLabel}
    style={props.style}
    class={props.class ?? "m-auto w-full max-w-sm shrink gap-3 rounded-(--radius) border border-border bg-popover p-5 shadow-2xl"}
  >
    {props.children}
  </Base>
);

/** Whether the user confirmed `action` (a destructive one) in the system's alert titled `title`. */
export async function confirm(title: string, action: string, description?: string) {
  const { action: chosen } = await AlertDialog.show({ title, description, actions: [{ id: "cancel", label: "Cancel", role: "cancel" }, { id: "ok", label: action, role: "destructive" }] });
  return chosen === "ok";
}
