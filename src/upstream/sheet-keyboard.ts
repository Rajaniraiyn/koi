// NSH workaround: a Sheet that slides in while the soft keyboard goes is relaid out under every frame of its slide.
// Ledger: "A Sheet opened with the soft keyboard up stutters as the keyboard goes" (nsh-upstream.md), not yet filed. Drop
// when nsh's Sheet puts the keyboard away itself and slides in once the window has its size back (delete this file and
// its use in `ui/sheet.tsx`).
import { effect, Keyboard, keyboardFrame, signal, untracked } from "nsh";
import { softKeyboard } from "../lib/input";

/** How long a soft keyboard's going may take, when it does not report its own, before the sheet stops waiting on it. */
const keyboardGoes = 250;

/**
 * Whether what is `wanted` (a sheet) may come in: at once with no soft keyboard up; with one up, the keyboard is put
 * away first and it comes in as the keyboard is gone. Android resizes the window for the keyboard (adjustResize), so a
 * sheet sliding in while the keyboard goes has its bottom edge, its height cap and the page under it all change under
 * every frame of its slide, and it stutters; the sequence costs the keyboard's own going (its reported duration), which
 * the slide would have shared the frames with anyway. A keyboard the sheet's own field raises later is left alone.
 */
export function afterKeyboard(wanted: () => boolean) {
  const clear = signal(untracked(() => wanted() && keyboardFrame().height <= softKeyboard));
  effect(() => {
    if (!wanted()) return clear.set(false);
    if (untracked(clear)) return;
    const { height, duration } = keyboardFrame();
    // Only a soft keyboard goes first: iOS's shortcuts bar over a hardware keyboard is no room the sheet fights over.
    if (height <= softKeyboard) return clear.set(true);
    untracked(() => Keyboard.dismiss());
    // Each step of its going wakes this again; the last one lets the sheet in, the timer if none comes.
    const timer = setTimeout(() => clear.set(true), (duration || keyboardGoes) + 100);
    return () => clearTimeout(timer);
  });
  return () => wanted() && clear();
}
