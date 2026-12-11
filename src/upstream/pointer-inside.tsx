// nsh-upstream.md, "`Button`: an `onMouseMove` on it replaces the tooltip's own": a `Button` with a `tooltip` loses the
// tooltip when it also has an `onMouseMove`. The handler stands on a view that fills the button instead (mouse events bubble
// from views inside), so the tooltip keeps its own tracking. Drop once both run on the button.
import { type MouseEvent, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";

/** Fills the button it stands in, and tells where the pointer is in it (points from its top left). */
export function PointerInside(props: { onMove: (event: MouseEvent) => void; children?: JSX.Element }) {
  return (
    <View onMouseMove={(event) => props.onMove(event)} class="w-full flex-1 justify-center">
      {props.children}
    </View>
  );
}
