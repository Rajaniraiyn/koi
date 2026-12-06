import { token, View } from "nsh";
import { TitleBar as Base } from "nsh/base";
import { currentWindow, isAvailable as hasWindow, type WindowRef } from "nsh/desktop";
import type { JSX } from "nsh/jsx-runtime";
import { narrow } from "../app/nav";
import { look } from "../settings/preferences";
import { island, mac, touch, windows } from "../lib/platform";

const control = () => token(touch ? "control-touch" : "control");
/** The pane's radius less the control's: the room around a control in the pane's corner. */
const cornerGap = () => token("radius-pane") - token("radius-control");
export const paneTop = () => (windows ? 0 : token("pane-inset"));
const paneRow = () => control() + 2 * cornerGap();
/** The pane's border width. */
const hairline = 1;
const appBarHeight = () => paneRow() + 2 * paneTop();
/** macOS traffic lights (14 points tall), centered in the bar and as far from the left edge as from the top. */
const controlsOffset = () => {
  const at = (appBarHeight() - 14) / 2;
  return { x: at, y: at };
};
export const hiddenTitleBar = () => ({ style: "hidden" as const, height: appBarHeight(), controlsOffset: mac ? controlsOffset() : undefined });
const barHeight = (window: WindowRef | undefined) => window?.titleBar().height || appBarHeight();

/** Whether the panes float as rounded islands: not in a narrow window, nor when Appearance sets them flush. */
export const insetPanes = () => island && !narrow() && look().pane === "inset";

/** The main pane as one island; on Windows its top right corner stays square under the caption buttons. */
export const paneClass = () =>
  insetPanes()
    ? `mb-(--pane-inset) ${windows ? "rounded-tr-none" : "mr-(--pane-inset)"} overflow-hidden rounded-(--radius-pane) border border-line bg-background shadow-xs`
    : "bg-background";

/**
 * `inset`: the main pane's top row (the window's bar when narrow). `floating`: a panel floating over the window
 * (the narrow drawer), always inset. `fit`: as wide as its content.
 */
export function TitleBar(props: { class?: string; inset?: boolean; floating?: boolean; fit?: boolean; children: JSX.Element }) {
  const window = hasWindow ? currentWindow() : undefined;
  const inset = () => props.floating || (props.inset && !narrow());
  const height = () => (inset() ? Math.max(barHeight(window) - 2 * paneTop(), paneRow()) - 2 * hairline : barHeight(window));
  return (
    <Base class={`shrink-0 ${props.class ?? ""}`} style={{ minHeight: height() }}>
      {/* Base's padding only clears the window controls; this view adds the row's own. */}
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
