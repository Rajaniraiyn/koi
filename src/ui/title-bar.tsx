import { keyboardFrame, token, View } from "nsh";
import { TitleBar as Base } from "nsh/base";
import { currentWindow, isAvailable as hasWindow, type WindowRef } from "nsh/desktop";
import type { JSX } from "nsh/jsx-runtime";
import { look } from "../settings/preferences";
import { cells, conventions } from "../lib/traits";
import { short, stacked } from "./space";

/** Windows' caption buttons sit flush with the top right corner, so nothing is left over them. */
const flush = conventions.windowControls === "flush";

/** Every header's row, from one token pair: the size scale's bar, which follows the input (a pointer's dense, the OS's
 * for a finger), and its short form in a short room (a phone on its side, a short window). A page's header, a pane's
 * title row, the sidebar's and the drawer's top rows and the window's bar all take it, so they share one height and
 * one baseline across panes and pages. */
export const headerHeight = () => token(short() ? "bar-short" : "bar");
/** The room over an island pane (and under its bar's row): none on Windows, whose caption buttons sit flush; half in a
 * short room. */
export const paneTop = () => (flush ? 0 : short() ? token("pane-inset") / 2 : token("pane-inset"));
/** The pane's border width. */
const hairline = 1;
/** What a bar beside an island pane adds to the row: the island's margin over it and the same under. */
const margins = () => (insetPanes() ? 2 * paneTop() : 0);
/** The window's bar: the header's row, and the island's margins where the panes float. */
const appBarHeight = () => headerHeight() + margins();
/** macOS traffic lights (14 points tall), centered in the bar and as far from the left edge as from the top. */
const controlsOffset = () => {
  const at = (appBarHeight() - 14) / 2;
  return { x: at, y: at };
};
export const hiddenTitleBar = () => ({ style: "hidden" as const, height: appBarHeight(), controlsOffset: conventions.windowControls === "inset" ? controlsOffset() : undefined });
const barHeight = (window: WindowRef | undefined) => window?.titleBar().height || appBarHeight();

/** A soft keyboard fills most of a short window (a phone on its side): the bars step aside for the field being typed
 * in, as a page panned up under the keyboard would, and come back with the keyboard's going. They stay mounted. */
const yielding = () => short() && keyboardFrame().height > 0;

/** Whether the panes float as rounded islands: not in a narrow window, nor when Appearance sets them flush. */
export const insetPanes = () => !cells && !stacked() && look().pane === "inset";

/** The main pane as one island; on Windows its top right corner stays square under the caption buttons. */
export const paneClass = () =>
  insetPanes()
    ? `mb-(--pane-inset) ${flush ? "rounded-tr-none" : "mr-(--pane-inset)"} overflow-hidden rounded-(--radius-pane) border border-line bg-background shadow-xs`
    : "bg-background";

/**
 * `inset`: the main pane's top row (the window's bar when narrow). `floating`: a panel floating over the window
 * (the narrow drawer), always inset. `fit`: as wide as its content.
 */
export function TitleBar(props: { class?: string; inset?: boolean; floating?: boolean; fit?: boolean; children: JSX.Element }) {
  const window = hasWindow ? currentWindow() : undefined;
  const inset = () => props.floating || (props.inset && !cells && !stacked());
  // Inset, the row sits inside the island, under its margin and border: its middle is the bar's.
  const height = () => (inset() ? barHeight(window) - margins() - 2 * hairline : barHeight(window));
  return (
    <Base testID="title-bar" class={`shrink-0 ${props.class ?? ""} ${!window && yielding() ? "hidden" : ""}`} style={{ minHeight: height() }}>
      {/* Base's padding only clears the window controls; this view adds the row's own. */}
      <View
        testID="bar"
        desktop={{ windowDrag: true }}
        class={`min-w-0 flex-row items-center gap-(--bar-gap) px-(--bar-inset) ${props.fit ? "" : "flex-1"}`}
        style={{ minHeight: height() }}
      >
        {props.children}
      </View>
    </Base>
  );
}
