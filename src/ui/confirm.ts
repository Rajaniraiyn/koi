// Asks before a destructive action, in the system's alert.
import { AlertDialog } from "nsh/base";

export async function confirm(title: string, action: string, description?: string) {
  const { action: chosen } = await AlertDialog.show({ title, description, actions: [{ id: "cancel", label: "Cancel", role: "cancel" }, { id: "ok", label: action, role: "destructive" }] });
  return chosen === "ok";
}
