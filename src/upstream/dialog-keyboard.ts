// NSH workaround: a Dialog's popup taller than the window is clipped, and nothing lifts it over the soft keyboard.
// Ledger: "Dialog: a popup taller than the window is clipped, not fitted or scrolled" (nsh-upstream.md). Upstream: #5430,
// closed by PR #5460, merged 2026-12-10: drop on the NSH release after 0.9.0 (delete this file and its use in
// `ui/dialog.tsx`; the popup's `shrink` and the tall parts' `Scroll` are the documented idiom and stay).
import { keyboardFrame, token, type ViewStyle } from "nsh";

/** With the software keyboard up, the dialog rests just above it rather than centered behind it. Read in a binding. */
export const aboveKeyboard = (): ViewStyle => {
  const keyboard = keyboardFrame().height;
  return keyboard ? { marginBottom: keyboard + token("pane-inset") } : {};
};
