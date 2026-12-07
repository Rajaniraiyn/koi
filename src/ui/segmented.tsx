// The segmented control: a few exclusive choices side by side, the chosen one filled with the tonal selection color
// (`bg-selected`, as a selected row is) rather than lifted. Heights follow the input through the control tokens.
//
// One selection, sliding (nsh's guides, "Surfaces, lists and navigation"; Emil Kowalski's tabs): a single thumb sits
// under the chosen segment and glides to the next one on the structural spring when a press changes it, so the eye
// follows the choice instead of seeing one fill go out and another come on. What the keyboard does lands at once (the
// arrows move it without motion), and so does everything under reduced motion. Until the segments are measured, the
// chosen one carries the fill itself, so nothing is missing in the first frame.
import { effect, reduceMotion, signal, Text, token, untracked, View, type ViewRef } from "nsh";
import { Radio, RadioGroup } from "nsh/base";
import { SegmentedControl } from "nsh-system-controls";
import { conventions } from "../lib/traits";
import { feedback } from "./feedback";
import { Icon } from "./glyph";
import { pressReach, structural } from "./motion";
import { selectionFill } from "./row";
import { concentric, corners, iconSize, slopFor, smallHeight } from "./scale";
import { focusRing, hover } from "./states";
import { type } from "./type";

/** The track's edge (the OS's hairline) and padding round the segments: a segment's corners nest in the track's that far
 * in. */
const trackInset = () => token("hairline") + 2;

export type SegmentOption<Id extends string> = { id: Id; label: string; icon?: string };

type SegmentedProps<Id extends string> = { label: string; options: readonly SegmentOption<Id>[]; value: Id; onChange: (id: Id) => void };

/** The system's segmented control where the OS has one (OS axis, `conventions.systemControls`: iOS), else Koi's own.
 * The system's shows titles only (its icons are SF Symbols, Koi's are drawings) and plays its own haptics. */
export function Segmented<Id extends string>(props: SegmentedProps<Id>) {
  return (
    <If when={conventions.systemControls.segmented} else={<DrawnSegmented {...props} />}>
      <SegmentedControl
       
        accessibilityLabel={props.label}
        items={props.options.map((option) => ({ title: option.label }))}
        selectedIndex={props.options.findIndex((option) => option.id === props.value)}
        onChange={({ index }) => {
          const option = props.options[index];
          if (option) props.onChange(option.id);
        }}
      />
    </If>
  );
}

function DrawnSegmented<Id extends string>(props: SegmentedProps<Id>) {
  const frames = signal<Partial<Record<string, { x: number; width: number }>>>({});
  const chosen = () => frames()[props.value];
  let thumb: ViewRef | undefined;
  let pressedAt = Number.NEGATIVE_INFINITY;
  let was = untracked(() => props.value);
  effect(() => {
    const now = props.value;
    if (now === was) return;
    was = now;
    if (!reduceMotion() && Date.now() - pressedAt < pressReach) thumb?.animateLayout({ type: "spring", ...structural });
  });
  const radius = () => concentric(token("radius-control"), trackInset());
  // The OS's selection while the window has the focus, its neutral one while it has not (`row.tsx`).
  const fill = selectionFill();
  return (
    <View onTouchStartCapture={() => (pressedAt = Date.now())}>
      <RadioGroup axis="horizontal" accessibilityLabel={props.label} class={`flex-row rounded-(--radius-control) ${corners} border-(length:--hairline) border-input bg-muted p-0.5`}>
        <If when={chosen()}>
          {(frame) => (
            <View
              ref={(ref) => (thumb = ref)}
              testID="segment-thumb"
              accessibilityElementsHidden
              class={`absolute top-0.5 bottom-0.5 ${corners} ${fill()}`}
              style={{ left: frame().x, width: frame().width, borderRadius: radius() }}
            />
          )}
        </If>
        <Each of={props.options}>
          {(option) => (
            <Radio
              checked={props.value === option().id}
              onChange={() => {
              // A press's change ticks under the finger; the arrows' lands silently.
              if (Date.now() - pressedAt < pressReach) feedback.selectionChanged();
              props.onChange(option().id);
            }}
              onLayout={({ bounds }) => frames.update((all) => ({ ...all, [option().id]: { x: bounds.origin.x, width: bounds.size.width } }))}
              hitSlop={{ top: slopFor("control-sm"), bottom: slopFor("control-sm") }}
              // The hover wash is the segment's own; the chosen one's fill is the thumb under it once measured.
              class={`group ${smallHeight} ${corners} flex-row items-center justify-center gap-1.5 px-3 ${hover("hover:bg-hover")} ${chosen() ? "" : `aria-checked:${fill()}`} ${focusRing}`}
              style={{ borderRadius: radius() }}
            >
              <If when={option().icon}>{(icon) => <Icon icon={icon()} size={iconSize.inline} class="text-muted-foreground group-checked:text-foreground" />}</If>
              <Text class={`select-none ${type.label} text-muted-foreground group-checked:font-medium group-checked:text-foreground`}>{option().label}</Text>
            </Radio>
          )}
        </Each>
      </RadioGroup>
    </View>
  );
}
