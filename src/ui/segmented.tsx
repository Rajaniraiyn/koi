// The segmented control: a few exclusive choices side by side, the chosen one filled with the tonal selection color
// (`bg-selected`, as a selected row is) rather than lifted. Heights follow the input through the control tokens.
//
// One selection, sliding (nsh's guides, "Surfaces, lists and navigation"; Emil Kowalski's tabs): the chosen segment
// carries the thumb, a shared element (nsh's `sharedElement`) of the control's own key, so when a press chooses
// another segment the thumb leaves the old one and comes into the new one as one view gliding on the structural spring,
// and the eye follows the choice instead of seeing one fill go out and another come on. What the keyboard does lands
// at once (the arrows move it without motion: a thumb made while the keyboard is the input carries no key, so it pairs
// with nothing), and nsh places it at once under reduced motion. Nothing is measured: the thumb is the segment's own.
import { Text, token, View } from "nsh";
import { Radio, RadioGroup } from "nsh/base";
import { SegmentedControl } from "nsh-system-controls";
import { conventions } from "../lib/traits";
import { feedback } from "./feedback";
import { Icon } from "./glyph";
import { shared, structuralMove } from "./motion";
import { selectionFill } from "./row";
import { concentric, corners, iconSize, slopFor, smallHeight } from "./scale";
import { focusRing, hover } from "./states";
import { type } from "./type";

/** The track's edge (the OS's hairline) and padding round the segments: a segment's corners nest in the track's that far
 * in. */
const trackInset = () => token("hairline") + 2;

export type SegmentOption<Id extends string> = { id: Id; label: string; icon?: string };

type SegmentedProps<Id extends string> = { label: string; options: readonly SegmentOption<Id>[]; value: Id; onChange: (id: Id) => void };

/** Tells the app of a choice, then its feedback (a tick under the finger, the trackpad's tap, a sound). */
const choose = <Id extends string>(props: SegmentedProps<Id>, id: Id) => (props.onChange(id), feedback.selectionChanged());

/** The system's segmented control where the OS has one (OS axis, `conventions.systemControls`: UIKit's on iOS, AppKit's
 * on macOS), else Koi's own. The system's shows titles only (its icons are SF Symbols, Koi's are drawings). Koi's feedback
 * follows a choice on either, as the switch's follows a flip (`feedback` keeps the keyboard's silent). */
export function Segmented<Id extends string>(props: SegmentedProps<Id>) {
  return (
    <If when={conventions.systemControls.segmented} else={<DrawnSegmented {...props} />}>
      <SegmentedControl
        accessibilityLabel={props.label}
        items={props.options.map((option) => ({ value: option.id, title: option.label }))}
        value={props.value}
        onChange={({ value }) => {
          const option = props.options.find((option) => option.id === value);
          if (option) choose(props, option.id);
        }}
      />
    </If>
  );
}

/** Each drawn control's thumb has a key of its own, so two controls on a page never trade thumbs. */
let controls = 0;

function DrawnSegmented<Id extends string>(props: SegmentedProps<Id>) {
  const thumbKey = `segment-thumb-${++controls}`;
  const radius = () => concentric(token("radius-control"), trackInset());
  // The OS's selection while the window has the focus, its neutral one while it has not (`row.tsx`).
  const fill = selectionFill();
  return (
    <RadioGroup axis="horizontal" accessibilityLabel={props.label} class={`flex-row rounded-(--radius-control) ${corners} border-(length:--hairline) border-input bg-muted p-0.5`}>
      <Each of={props.options}>
        {(option) => (
          <Radio
            checked={props.value === option().id}
            onChange={() => choose(props, option().id)}
            hitSlop={{ top: slopFor("control-sm"), bottom: slopFor("control-sm") }}
            // The hover wash is the segment's own; the chosen one's fill is its thumb, under its content.
            class={`group relative ${smallHeight} ${corners} flex-row items-center justify-center gap-1.5 px-3 ${hover("hover:bg-hover")} ${focusRing}`}
            style={{ borderRadius: radius() }}
          >
            <If when={props.value === option().id}>
              <View
                testID="segment-thumb"
                accessibilityElementsHidden
                sharedElement={shared(thumbKey)}
                sharedTransition={structuralMove}
                class={`absolute inset-0 ${corners} ${fill()}`}
                style={{ borderRadius: radius() }}
              />
            </If>
            <If when={option().icon}>{(icon) => <Icon icon={icon()} size={iconSize.inline} class="text-muted-foreground group-checked:text-foreground" />}</If>
            <Text class={`select-none ${type.label} text-muted-foreground group-checked:font-medium group-checked:text-foreground`}>{option().label}</Text>
          </Radio>
        )}
      </Each>
    </RadioGroup>
  );
}
