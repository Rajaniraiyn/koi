// The app's bottom sheet: what a hand on the glass gets in a compact width in place of an anchored menu or popover
// (`ui/surface.ts`). Its content sits `--sheet-inset` from its sides (`scale.ts` `inset.sheet`).
// nsh's `Sheet` brings the drag, the detents, the backdrop and the modal focus; this gives it the sheet material, the
// system's wider top corners, the grabber and the safe area, and makes it the topmost layer for a hardware Escape.
// Every sheet has the grabber (Material's drag handle, iOS's grabber) and no close button: a drag down, a tap on the
// scrim, Back and Escape close it. Android's sheets are opaque, Material's surface container (a sheet's popup draws no
// backdrop blur there, so the translucent material would show the page through it); elsewhere it is the sheet
// material. In a wide room it is no wider than Material's sheets (640), centered, rather than a strip across the window.
import { cleanup, context, effect, keymap, safeArea, signal, type Signal, untracked, View, windowSize } from "nsh";
import { Sheet, type SheetDetent } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { opaqueSheets } from "../lib/traits";
import { afterKeyboard } from "../upstream/sheet-keyboard";
import { feedback } from "./feedback";
import { material, sheetCorners } from "./material";

// OS: Android's sheets are opaque (`traits.opaqueSheets`).
const surface = () => (opaqueSheets ? { class: "bg-popover text-popover-foreground", style: undefined } : material("sheet"));

/**
 * What a sheet opened from inside it tells as it opens and as it closes (or goes away): a surface whose shape depends on
 * being in use keeps it while its own sheet is open. The composer's card would otherwise fall back to its pill when its
 * text loses the focus under the sheet (Android's, as a finger lands on it), and take the picker, and its sheet with
 * it, away mid-drag. (Hiding the picker instead of unmounting it does not keep the sheet: a sheet whose owner is
 * `display: none` is hidden with it.)
 */
export const SheetHost = context<((open: boolean) => void) | undefined>(undefined);

// A composer's native modals hand off after the first one's exit. Each sheet keeps its own content and measurement.
const owners = new WeakMap<(open: boolean) => void, Signal<symbol | undefined>>();
function ownerOf(host: (open: boolean) => void) {
  let owner = owners.get(host);
  if (!owner) owners.set(host, owner = signal<symbol>());
  return owner;
}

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
  const owner = host && ownerOf(host);
  const id = Symbol();
  const mine = () => owner?.() === id;
  const settled = afterKeyboard(() => props.open && (!owner || mine()));
  const shown = () => settled();
  const release = () => {
    if (mine()) owner?.set(undefined);
  };
  cleanup(release);
  effect(() => {
    if (props.open && owner?.() === undefined) owner?.set(id);
  });
  effect(() => {
    if (props.open || !mine()) return;
    // A sheet cancelled before its first layout can go away without a native close event.
    // NSH caps a native exit at two seconds.
    const timeout = setTimeout(release, 2100);
    return () => clearTimeout(timeout);
  });
  effect(() => {
    if (!host || !(props.open || mine())) return;
    host(true);
    return () => host(false);
  });
  // Opening and closing are told (`feedback` decides what plays), not the sheet's first draw.
  let wasShown = untracked(shown);
  effect(() => {
    const now = shown();
    if (now === wasShown) return;
    wasShown = now;
    feedback.sheetToggled(now);
  });
  // The newest binding of a key runs first, so Escape closes the sheet ahead of the composer's (which would deny an
  // approval waiting under it).
  effect(() => {
    if (shown()) return keymap.bind("escape", () => props.onOpenChange(false), { when: "always", overFocused: true });
  });
  return (
    <Sheet
      open={shown()}
      onOpenChange={(event) => props.onOpenChange(event.open)}
      onClose={() => {
        if (props.open) return;
        release();
        props.onClose?.();
      }}
      side="bottom"
      detents={props.detents}
      // A drag that comes to rest at another height marks it, as a detent.
      onDetentChange={() => feedback.detentChanged()}
      footer={props.footer}
      closeOnSwipe
      grabber
      // The grabber takes the drag across the sheet's top edge; the handle drawn in it is the systems' small one.
      grabberClass="w-full items-center pt-2 pb-1"
      grabberContent={<View class="h-1 w-9 rounded-full bg-faint" />}
      grabberAccessibilityLabel={`${props.accessibilityLabel} sheet height`}
      popupClass={`mx-auto w-full max-w-160 overflow-hidden pb-[env(safe-area-inset-bottom)] ${surface().class}`}
      popupStyle={{ ...surface().style, ...sheetCorners(), maxHeight: Math.min(props.maxHeight ?? Infinity, Math.max(0, windowSize().height - safeArea().top)) }}
      backdropClass="bg-scrim"
      accessibilityLabel={props.accessibilityLabel}
    >
      {props.children}
    </Sheet>
  );
}
