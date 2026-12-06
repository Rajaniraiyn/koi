// A row of the window's own title bar: nsh's `TitleBar`, which drags the window,
// does the system's double click and steps aside from the window's controls
// only where it overlaps them (`titleBar()`'s `left` and `right`: macOS's
// traffic lights, Windows' caption buttons, GTK's buttons where the desktop's
// `gtk-decoration-layout` has any; none on a tiling desktop that draws none).
//
// Its height is the app's, from the theme, and `app.tsx` gives it to the window
// so the system centers its controls in it: the main pane's row is a control
// with the pane's radius less the control's around it, so the corners of a
// control in the pane's corner are concentric with the pane's; the window's bar
// is that row and the pane's inset above and below it. Windows draws its caption
// buttons flush in the window's top right corner, as tall as the bar: there the
// pane meets the window's top edge and its row is the window's bar. A narrow
// window's pane goes edge to edge (`shell.tsx`), as libadwaita's does when it
// collapses: its row is then the window's bar too.
import { platform, token, View } from "nsh";
import { TitleBar as Base } from "nsh/base";
import { currentWindow, isAvailable as hasWindow, type WindowRef } from "nsh/desktop";
import type { JSX } from "nsh/jsx-runtime";
import { island, narrow, touch } from "../nav";
import { look } from "../settings";

/** The window has a system material behind it: macOS's sidebar material, Windows 11's Mica Alt (GTK draws none). */
export const material = platform.os === "macos" || platform.os === "windows";

/** A control's height, a pointer's or a finger's. */
const control = () => token(touch ? "control-touch" : "control");
/** The room between a control and the pane's edges where it sits in the pane's corner: the pane's radius less the control's. */
export const cornerGap = () => token("radius-pane") - token("radius-control");
/** How far the main pane is from the window's top: the pane's inset, or none under Windows' caption buttons. */
export const paneTop = () => (platform.os === "windows" ? 0 : token("pane-inset"));
/** The main pane's row: a control with the corner's gap above and below it, from the pane's outer edge. */
const paneRow = () => control() + 2 * cornerGap();
/** The pane's border, inside its edge: the row's padding is the corner's gap less it. */
const hairline = 1;
/** The window's title bar's height: the pane's row and its distance from the window's top above and below it. */
export const appBarHeight = () => paneRow() + 2 * paneTop();
/**
 * macOS's traffic lights (14 points tall), centered in the bar and as far from the window's left edge as from its top:
 * in the sidebar's row, or in the main pane's corner with the sidebar hidden, as far from the pane's edges.
 */
export const controlsOffset = () => {
  const at = (appBarHeight() - 14) / 2;
  return { x: at, y: at };
};
/** The window's title bar, hidden for the app's own, as `app.tsx` and Settings' window give it. */
export const hiddenTitleBar = () => ({ style: "hidden" as const, height: appBarHeight(), controlsOffset: platform.os === "macos" ? controlsOffset() : undefined });
/** The title bar's height where it is drawn now in `window`: the window's, else the app's own. */
const barHeight = (window: WindowRef | undefined) => window?.titleBar().height || appBarHeight();

/**
 * Whether the main pane and the panels beside it float as islands on the window's base (`shell.tsx`): inset from its
 * edges and each other, their corners rounded; not in a narrow window (edge to edge, as libadwaita's pane when its
 * sidebar collapses), nor when Appearance sets them flush (their color against the sidebar's sets them apart).
 */
export const insetPanes = () => island && !narrow() && look().pane === "inset";

/**
 * The main pane as one island (a pane with no panels docked beside it: the welcome, a narrow dock): its corners nested
 * in the window's; on Windows it meets the window's top right corner, where the caption buttons are, square there.
 */
export const paneClass = () =>
  insetPanes()
    ? `mb-(--pane-inset) ${platform.os === "windows" ? "rounded-tr-none" : "mr-(--pane-inset)"} overflow-hidden rounded-(--radius-pane) border border-line bg-background shadow-xs`
    : "bg-background";

/**
 * `inset`: the row at the top of the main pane (the island, `shell.tsx`), level with the window's controls and the
 * sidebar's row, its controls the corner's gap from the pane's edges; edge to edge in a narrow window, the window's
 * bar. `floating`: the row of a panel floating inset over the window (the narrow window's drawer), always inset.
 * `fit`: as wide as what it holds (the start of a tab bar), not the rest of its row.
 */
export function TitleBar(props: { class?: string; inset?: boolean; floating?: boolean; fit?: boolean; children: JSX.Element }) {
  const window = hasWindow ? currentWindow() : undefined;
  const inset = () => props.floating || (props.inset && !narrow());
  const height = () => (inset() ? Math.max(barHeight(window) - 2 * paneTop(), paneRow()) - 2 * hairline : barHeight(window));
  return (
    <Base class={`shrink-0 ${props.class ?? ""}`} style={{ minHeight: height() }}>
      {/* Its own padding past the controls' room: TitleBar's is the controls' only. */}
      <View
        desktop={{ windowDrag: true }}
        class={`min-w-0 flex-row items-center gap-1 ${props.fit ? "" : "flex-1"} ${inset() ? "" : "px-2"}`}
        style={{ minHeight: height(), paddingHorizontal: inset() ? cornerGap() - hairline : undefined }}
      >
        {props.children}
      </View>
    </Base>
  );
}
