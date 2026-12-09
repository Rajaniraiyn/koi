// Details behind a trigger: token counts, a cost breakdown, a session's facts. The one mechanism for anything a hover
// would otherwise be the only way to read, so every input reaches the same content (Input axis, `lib/input.ts`):
// - A pointer seen hovering (`hovering()`): resting on the trigger opens it after a beat, as nsh's `HoverCard` does,
//   and leaving closes it. A pen that has not hovered presses, as a finger does.
// - Any input: pressing the trigger opens and closes it, so a finger, a pen, a click, Enter and Space (the trigger
//   takes the keyboard's focus and is a button to a screen reader, which hears whether it is open). Escape, Back
//   and a press outside close it.
// - Where it opens is the surface rule's (`ui/surface.ts`, as every Koi surface): a hand on the glass in a compact width
//   gets the bottom sheet, with its grabber and the whole width; otherwise an anchored popover, at once when a key
//   opened it. Decided as it opens.
// Hover is never the only way: there is no hover-only information. Its content is made each time it opens and is the
// same in both forms, in the popover material's ink (`Surface`), so it reads in every scheme and palette.
import { Scroll, signal, Text, View } from "nsh";
import { HoverCard } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { hovering } from "../lib/input";
import { Surface } from "./material";
import type { PopupSide } from "./motion";
import { inset, overlay } from "./scale";
import { BottomSheet } from "./sheet";
import { focusRing } from "./states";
import { opening, openingMotion } from "./surface";
import { type } from "./type";

/** How long a resting pointer waits before the details open: longer than a tooltip's, as it covers what is under it. */
const restMs = 500;

export function Reveal(props: {
  /** What the trigger is and what opens: the trigger's name and the surface's (`"Turn usage"`). */
  label: string;
  /** A heading over the details, as the sheet's title; none keeps the content bare in the popover. */
  title?: string;
  trigger: JSX.Element;
  /** The details: made each time they open. */
  children: () => JSX.Element;
  placement?: "top" | "bottom";
  /** The popover's width class. */
  width?: string;
  /** The trigger frame's class (its width and shrink in a row). */
  class?: string;
}) {
  const open = signal(false);
  const opened = opening(open, "details");
  const side = signal<PopupSide>(props.placement ?? "bottom");
  const motion = () => openingMotion(opened().byKey, side());
  const content = () => (
    <>
      <If when={props.title}>{(title) => <Text role="header" class={`${type.body} font-semibold text-popover-foreground`}>{title()}</Text>}</If>
      {props.children()}
    </>
  );
  return (
    <>
      <HoverCard
        open={opened().form === "popup"}
        // A press is the trigger's own (below), so one press is one toggle on a phone, where nsh also reports it.
        onOpenChange={(event) => event.reason !== "triggerPress" && open.set(event.open)}
        openDelay={hovering() ? restMs : Number.POSITIVE_INFINITY}
        placement={props.placement ?? "bottom"}
        align="start"
        offset={overlay.clear}
        margin={overlay.margin}
        onPosition={({ placement }) => side.set(placement)}
        class={`min-w-0 ${props.class ?? ""}`}
        popupClass={`${props.width ?? "w-72"} max-w-full ${motion().class}`}
        popupStartingClass={motion().starting}
        popupEndingClass={motion().ending}
        trigger={
          <View
            role="button"
            focusable
            accessibilityLabel={props.label}
            accessibilityState={{ expanded: open() }}
            onPress={() => open.update((was) => !was)}
            class={`min-h-(--target) min-w-0 justify-center rounded-sm ${focusRing}`}
          >
            {props.trigger}
          </View>
        }
      >
        <Surface kind="popover" accessibilityLabel={`${props.label} details`} class="max-h-full shrink overflow-hidden rounded-(--radius)">
          {/* Taller details than the room beside the trigger (a session's, in a short window) scroll inside the card. */}
          <Scroll class="shrink" contentClass={`gap-2 ${inset.card}`}>{content()}</Scroll>
        </Surface>
      </HoverCard>
      <BottomSheet open={opened().form === "sheet"} onOpenChange={open.set} accessibilityLabel={`${props.label} details`}>
        <Scroll class="shrink" contentClass={`gap-2 ${inset.sheet} pt-1 pb-4`}>{content()}</Scroll>
      </BottomSheet>
    </>
  );
}
