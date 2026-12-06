// The app's bottom sheet: what a finger gets in place of an anchored menu or popover (`actions.tsx`, `picker.tsx`).
// nsh's `Sheet` brings the drag, the detents, the backdrop and the modal focus; this gives it the sheet material, the
// system's wider top corners, the grabber and the safe area, and makes it the topmost layer for a hardware Escape.
// Every sheet has the grabber (Material's drag handle, iOS's grabber) and no close button: a drag down, a tap on the
// scrim, Back and Escape close it. Android's sheets are opaque, Material's surface container (a sheet's popup draws no
// backdrop blur there, so the translucent material would show the page through it); elsewhere it is the sheet
// material. In a wide room it is no wider than Material's sheets (640), centered, rather than a strip across the window.
import { effect, keymap } from "nsh";
import { Sheet, type SheetDetent } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { opaqueSheets } from "../lib/traits";
import { material, sheetCorners } from "./material";

// OS: Android's sheets are opaque (`traits.opaqueSheets`).
const surface = () => (opaqueSheets ? { class: "bg-popover", style: undefined } : material("sheet"));

export function BottomSheet(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What screen readers call it (and tests find it by). */
  accessibilityLabel: string;
  /** None: as tall as its content. */
  detents?: SheetDetent[];
  onClose?: () => void;
  children: JSX.Element;
}) {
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
      closeOnSwipe
      grabber
      grabberClass="mx-auto mt-2 mb-1 h-1 w-9 rounded-full bg-faint"
      grabberAccessibilityLabel={`${props.accessibilityLabel} sheet height`}
      popupClass={`mx-auto w-full max-w-160 overflow-hidden pb-[env(safe-area-inset-bottom)] ${surface().class}`}
      popupStyle={{ ...surface().style, ...sheetCorners() }}
      backdropClass="bg-scrim"
      accessibilityLabel={props.accessibilityLabel}
    >
      {props.children}
    </Sheet>
  );
}
