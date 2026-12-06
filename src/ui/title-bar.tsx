// The window's band and its islands. The window's ground (the system's material, else the sidebar's color) runs edge to
// edge; its top row is the band: the sidebar's top row and the tab rail of every pane group along the window's top, each
// a `TitleBar` exactly a bar tall at the window's top, so the system's window controls (macOS's traffic lights, Windows'
// caption buttons, a GTK desktop's buttons) sit on the same middle line as every bar's controls, outside the panes. The
// panes are islands under it: rounded cards on the ground, one gap (`--pane-inset`) from the window's edges and from each
// other. Appearance's "flush" panes, a terminal's cells and a stacked window have no islands.
import { keyboardFrame, lifecycle, token, View } from "nsh";
import { TitleBar as Base } from "nsh/base";
import { currentWindow } from "nsh/desktop";
import type { JSX } from "nsh/jsx-runtime";
import { look } from "../settings/preferences";
import { cells, conventions, systemWindows } from "../lib/traits";
import { bar, corners } from "./scale";
import { short, stacked } from "./space";

/** Every header's row and the band's: the size scale's `--bar`, which follows the input (a pointer's dense, the OS's
 * for a finger) and the room (the short bar in a short room: a phone on its side, a short window; `roomTokens`). A
 * page's header, a pane group's rail, the sidebar's and the drawer's top rows and the window's band all take it, so they
 * share one height and one middle line across panes and pages. Views read the class (`scale.bar`); this is for what
 * needs the number (the window's own title bar, what lines up under the band). */
export const headerHeight = () => token("bar");

/** A rail between islands (a lower group's, a compact drawer's): as tall as its tabs (`--control-sm`) and a hairline's
 * margin round them, no more, so with the gap above it the room between two islands reads as the gap and a tab. Only the
 * window's top row is a bar tall, for the window's controls. */
export const stripMargin = 2;
export const stripHeight = () => token("control-sm") + 2 * stripMargin;

/** macOS's traffic lights (14 points tall), centered in the band and as far from the left edge as from the top. GTK
 * centers its buttons in the height asked for and ignores the offset; Windows draws its caption buttons the band's
 * height. The band's height is the token's, never read back from the window: on macOS a lower offset grows the height
 * the window reports. */
const controlsOffset = () => {
  const at = (headerHeight() - 14) / 2;
  return { x: at, y: at };
};
export const hiddenTitleBar = () => ({ style: "hidden" as const, height: headerHeight(), controlsOffset: conventions.windowControls === "inset" ? controlsOffset() : undefined });

/** A soft keyboard fills most of a short window (a phone on its side): the bars step aside for the field being typed
 * in, as a page panned up under the keyboard would, and come back with the keyboard's going. They stay mounted. */
const yielding = () => short() && keyboardFrame().height > 0;

/** Whether the panes are islands on the window's ground: not in a stacked window or a terminal, nor when Appearance sets
 * them flush. */
export const islands = () => !cells && !stacked() && look().pane === "inset";
/** The one gap: between the window's edges and the islands, and between two islands. */
export const gap = () => (islands() ? token("pane-inset") : 0);
/** An island's frame: a rounded card of the page's color, its edge a hairline and a soft shadow. */
export const islandClass = `overflow-hidden rounded-(--radius-pane) ${corners} border-(length:--hairline) border-line bg-background shadow-xs`;
/** A pane where there are no islands: the page's color, flush with its neighbours. */
export const paneClass = () => (islands() ? islandClass : "bg-background");

/** Whether the window the calling component renders in has the keyboard focus (state axis), as an accessor: call it
 * while rendering, where the window is known. The app in use (`lifecycle()`, any of its windows focused) and this one
 * the focused one, which the window's state says where there is one (Settings' window takes the focus from the main
 * one). */
export function windowActive(): () => boolean {
  const window = currentWindow();
  return () => lifecycle() === "active" && (window.state()?.focused ?? true);
}

/**
 * What a window without the focus dims, by its OS (`conventions.inactiveWindow`), as an accessor of the class to add:
 * `bar`, a whole bar's content (its glyphs, labels and title: macOS, GNOME); `title`, a title on a bar where only the
 * title dims (Windows' caption). The window's controls are the system's and dim themselves. Call it while rendering.
 */
export function inactive(part: "bar" | "title"): () => string {
  const active = windowActive();
  const dims = conventions.inactiveWindow === (part === "bar" ? "chrome" : "title");
  return () => (dims && !active() ? "opacity-50" : "");
}

/**
 * A row of the band, or any bar of the app's own drawing in a desktop window: it drags the window and steps clear of the
 * window's controls only where it meets them (nsh's `TitleBar` measures that where it is). `fit`: as wide as its content.
 * `inset`: from its start and end to its first and last control, where not the bar's (a tab rail's, its tabs' gap).
 */
export function TitleBar(props: { class?: string; fit?: boolean; inset?: { start: number; end: number }; children: JSX.Element }) {
  const dim = inactive("bar");
  return (
    <Base testID="title-bar" class={`shrink-0 ${bar} ${props.class ?? ""} ${!systemWindows && yielding() ? "hidden" : ""}`}>
      {/* Base's padding only clears the window controls; this view adds the row's own. */}
      <View
        testID="bar"
        desktop={{ windowDrag: true }}
        class={`${bar} min-w-0 flex-row items-center gap-(--bar-gap) ${props.inset === undefined ? "px-(--bar-inset)" : ""} ${props.fit ? "" : "flex-1"} ${dim()}`}
        style={{ paddingLeft: props.inset?.start, paddingRight: props.inset?.end }}
      >
        {props.children}
      </View>
    </Base>
  );
}
