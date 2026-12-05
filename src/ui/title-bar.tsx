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
// pane meets the window's top edge and its row is the window's bar.
import { platform, token, View } from "nsh";
import { TitleBar as Base } from "nsh/base";
import { isAvailable as hasWindow, titleBar } from "nsh/desktop";
import type { JSX } from "nsh/jsx-runtime";
import { touch } from "../nav";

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
/** The title bar's height where it is drawn now: the window's, else the app's own. */
export const barHeight = () => (hasWindow && titleBar().height) || appBarHeight();

/**
 * `inset`: the row at the top of the main pane (the island, `shell.tsx`), level with the window's controls and the
 * sidebar's row, its controls the corner's gap from the pane's edges.
 */
export function TitleBar(props: { class?: string; inset?: boolean; children: JSX.Element }) {
  const height = () => (props.inset ? Math.max(barHeight() - 2 * paneTop(), paneRow()) - 2 * hairline : barHeight());
  return (
    <Base class={`shrink-0 ${props.class ?? ""}`} style={{ minHeight: height() }}>
      {/* Its own padding past the controls' room: TitleBar's is the controls' only. */}
      <View
        desktop={{ windowDrag: true }}
        class={`min-w-0 flex-1 flex-row items-center gap-1 ${props.inset ? "" : "px-2"}`}
        style={{ minHeight: height(), paddingHorizontal: props.inset ? cornerGap() - hairline : undefined }}
      >
        {props.children}
      </View>
    </Base>
  );
}
