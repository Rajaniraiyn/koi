// The app's bottom sheet: what a finger gets in place of an anchored menu or popover (`actions.tsx`, `picker.tsx`).
// nsh's `Sheet` brings the drag, the detents, the backdrop and the modal focus; this gives it the sheet material, the
// system's wider top corners, the grabber and the safe area, and makes it the topmost layer for a hardware Escape.
// Every sheet has the grabber (Material's drag handle, iOS's grabber) and no close button: a drag down, a tap on the
// scrim, Back and Escape close it. Android's sheets are opaque, Material's surface container (a sheet's popup draws no
// backdrop blur there, so the translucent material would show the page through it); elsewhere it is the sheet
// material. In a wide room it is no wider than Material's sheets (640), centered, rather than a strip across the window.
import { context, effect, keymap } from "nsh";
import { Sheet, type SheetDetent } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { opaqueSheets } from "../lib/traits";
import { material, sheetCorners } from "./material";

// OS: Android's sheets are opaque (`traits.opaqueSheets`).
const surface = () => (opaqueSheets ? { class: "bg-popover", style: undefined } : material("sheet"));

/**
 * What a sheet opened from inside it tells as it opens and as it closes (or goes away): a surface whose shape depends on
 * being in use keeps it while its own sheet is open. The composer's card would otherwise fall back to its pill when its
 * text loses the focus under the sheet (Android's, as a finger lands on it), and take the picker, and its sheet with
 * it, away mid-drag. (Hiding the picker instead of unmounting it does not keep the sheet: a sheet whose owner is
 * `display: none` is hidden with it.)
 */
export const SheetHost = context<((open: boolean) => void) | undefined>(undefined);

export function BottomSheet(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What screen readers call it (and tests find it by). */
  accessibilityLabel: string;
  /** None: as tall as its content. */
  detents?: SheetDetent[];
  maxHeight?: number;
  footer?: JSX.Element;
  onClose?: () => void;
  children: JSX.Element;
}) {
  const host = SheetHost();
  effect(() => {
    if (!props.open || !host) return;
    host(true);
    return () => host(false);
  });
  // The newest binding of a key runs first, so Escape closes the sheet ahead of the composer's (which would deny an
  // approval waiting under it).
  effect(() => {
    if (props.open) return keymap.bind("escape", () => props.onOpenChange(false), { when: "always", overFocused: true });
  });
  return (
    <Sheet
      open={props.open}
      onOpenChange={(event) => props.onOpenChange(event.open)}
      onClose={() => props.onClose?.()}
      side="bottom"
      detents={props.detents}
      footer={props.footer}
      closeOnSwipe
      grabber
      grabberClass="mx-auto mt-2 mb-1 h-1 w-9 rounded-full bg-faint"
      grabberAccessibilityLabel={`${props.accessibilityLabel} sheet height`}
      popupClass={`mx-auto w-full max-w-160 overflow-hidden pb-[env(safe-area-inset-bottom)] ${surface().class}`}
      popupStyle={{ ...surface().style, ...sheetCorners(), maxHeight: props.maxHeight }}
      backdropClass="bg-scrim"
      accessibilityLabel={props.accessibilityLabel}
    >
      {props.children}
    </Sheet>
  );
}
