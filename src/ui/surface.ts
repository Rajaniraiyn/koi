// Which form an overlay takes: the one decision behind every Koi surface that opens over the content (an item's actions,
// a choice, details behind a trigger, a short form). It is the window's to make (`space.tsx`: the window decides what
// overlays the whole surface), with the input that opened it (`lib/input.ts`), and it is made once, as the surface
// opens, and held while it is open: a resize or a new input never swaps a surface under the hand using it.
//
// | Opened by                     | Window                        | Actions (⋯, long press)  | Choice (picker, select)              | Details (reveal) | Form           |
// |-------------------------------|-------------------------------|--------------------------|--------------------------------------|------------------|----------------|
// | the keyboard (`keyed()`)      | any                           | menu at the trigger      | popover at the trigger               | popover          | dialog         |
// | a right click                 | any                           | the OS's menu (`conventions.contextMenu`), else the drawn menu at the pointer (`actions.tsx`)                       |
// | a mouse or trackpad           | any                           | menu at the trigger      | popover at the trigger               | popover          | dialog         |
// | a finger or pen (`direct()`)  | compact width                 | bottom sheet             | bottom sheet (iOS: a short list is the system's menu) | bottom sheet | bottom sheet |
// | a finger or pen               | medium width up, height to spare | menu at the finger, touch padding | popover, touch rows    | popover          | dialog         |
// | a finger or pen               | medium width up, compact height  | menu at the finger    | popover; a long list a full-height sheet | popover      | dialog         |
//
// Why each line:
// - The keyboard never moves the hand: what it opens appears where the focus is, at once, its focus on the first item
//   (WAI-ARIA's menu button; nsh's guides, "what the keyboard does never animates"), in every room.
// - A pointer is precise and the window is its own: anchored, as WinUI's flyouts, macOS's menus and GNOME's and KDE's
//   popovers are, at every width (a narrow desktop window keeps its popovers).
// - A hand on the glass covers what is under it. In a compact width the anchored popover has no room beside the finger,
//   so the surface rises from the bottom edge the thumb reaches (UIKit adapts popovers to sheets in a compact width;
//   Material's bottom sheets). From a medium width up the finger keeps the popover at its trigger (iPadOS, Android
//   tablets), with a finger's rows and padding (the target tokens follow `coarse()`; WinUI widens a menu opened by
//   touch). A compact height leaves a popover little room: short lists still fit beside the finger, a long one becomes
//   a sheet of the whole height, which scrolls.
// - A pen is direct, like a finger (Android handles a stylus as touch input): it gets the sheet in a compact width and
//   the popover beside it otherwise, at a pointer's dense sizes.
import { computed, untracked, type Accessor } from "nsh";
import { direct, keyed } from "../lib/input";
import { popupMotion, type PopupSide } from "./motion";
import { windowClass } from "./space";

/** What the surface holds: an item's `actions`, a `choice` of a value, `details` behind a trigger, a short `form`. */
export type OverlayKind = "actions" | "choice" | "details" | "form";
/** `popup`: anchored at its trigger or the pointer (a menu, a popover), or a centered dialog for a form; `sheet`: the
 * app's bottom sheet, as tall as its content; `full-sheet`: the bottom sheet at the window's whole height. */
export type OverlayForm = "popup" | "sheet" | "full-sheet";

/** The form a surface of `kind` takes if it opens now (the table above). `long`: a choice that would not fit a short
 * room's popover. Read it as the surface opens and hold it (`opening`, or untracked in a body that opens with it). */
export function overlayForm(kind: OverlayKind, long = false): OverlayForm {
  if (keyed() || !direct()) return "popup";
  const room = windowClass();
  if (room.width === "compact") return "sheet";
  if (room.height === "compact" && kind === "choice" && long) return "full-sheet";
  return "popup";
}

/** How a surface opened: its form while open (none while shut), and whether the keyboard opened it, which it keeps
 * while it closes, so it goes as it came. */
export interface Opening {
  form?: OverlayForm;
  byKey: boolean;
}

/** The opening of a surface shown while `open()`: decided as it turns true, held until it turns false. */
export function opening(open: Accessor<boolean>, kind: OverlayKind, long?: () => boolean): Accessor<Opening> {
  return computed<Opening>((was) => {
    if (!open()) return { byKey: was?.byKey ?? false };
    if (was?.form) return was;
    return untracked(() => ({ form: overlayForm(kind, long?.() ?? false), byKey: keyed() }));
  });
}

const still = { class: "", starting: "", ending: "" };

/** A popup's motion out of `side` (`motion.ts`), or none when the keyboard opened it. Read in a binding. */
export const openingMotion = (byKey: boolean, side: PopupSide) => (byKey ? still : popupMotion(side));
