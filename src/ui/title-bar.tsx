// A row of the window's own title bar: nsh's `TitleBar`, which drags the window,
// does the system's double click, is as tall as the platform's title bar
// (`titleBar().height`: macOS's unified toolbar, as `app.tsx` asks, Windows'
// 32-point caption, GTK's 46-point header bar) and steps aside from the window's
// controls only where it overlaps them. Without a window (the web, a tablet,
// headless tests) it is the app's own bar, a control's height with an inset above and below.
import { token, View } from "nsh";
import { TitleBar as Base } from "nsh/base";
import { isAvailable as hasWindow, titleBar } from "nsh/desktop";
import type { JSX } from "nsh/jsx-runtime";
import { touch } from "../nav";

/** The title bar's height where it is drawn now: the platform's, else the app's own. */
/** A control's height, a pointer's or a finger's. */
const control = () => token(touch ? "control-touch" : "control");
/** The title bar's height where it is drawn now: the platform's, else the app's own (a control, with an inset above and below). */
export const barHeight = () => (hasWindow && titleBar().height) || control() + 2 * token("pane-inset");

/**
 * `inset`: the row of a pane inset from the window's top (the island, `app.tsx`): shorter by the inset above and below
 * it, so its middle stays level with the window's controls and the sidebar's row, but never shorter than a control.
 */
export function TitleBar(props: { class?: string; inset?: boolean; children: JSX.Element }) {
  const height = () => (props.inset ? Math.max(barHeight() - 2 * token("pane-inset"), control()) : barHeight());
  return (
    <Base class={`shrink-0 ${props.class ?? ""}`} style={{ minHeight: height() }}>
      {/* Its own padding past the controls' room: TitleBar's is the controls' only. */}
      <View desktop={{ windowDrag: true }} class="min-w-0 flex-1 flex-row items-center gap-1 px-2" style={{ minHeight: height() }}>
        {props.children}
      </View>
    </Base>
  );
}
