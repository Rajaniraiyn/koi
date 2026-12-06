// The segmented control: a few exclusive choices side by side, the chosen one filled with the tonal selection color
// (`bg-selected`, as a selected row is) rather than lifted; the fill holds under the pointer (`aria-checked:` outranks
// `hover:`, as the picker's chosen row does). Heights follow the input through the control tokens.
import { Text, token, View } from "nsh";
import { Radio, RadioGroup } from "nsh/base";
import { Icon } from "./glyph";
import { concentric, iconSize, slopFor, smallHeight } from "./scale";
import { focusRing, hover } from "./states";
import { type } from "./type";

/** The track's edge and padding round the segments: a segment's corners nest in the track's that far in. */
const trackInset = 1 + 2;

export type SegmentOption<Id extends string> = { id: Id; label: string; icon?: string };

export function Segmented<Id extends string>(props: { label: string; options: readonly SegmentOption<Id>[]; value: Id; onChange: (id: Id) => void }) {
  return (
    <RadioGroup axis="horizontal" accessibilityLabel={props.label} class="flex-row rounded-(--radius-control) border border-input bg-muted p-0.5">
      <Each of={props.options}>
        {(option) => (
          <Radio
            checked={props.value === option().id}
            onChange={() => props.onChange(option().id)}
            hitSlop={{ top: slopFor("control-sm"), bottom: slopFor("control-sm") }}
            class={`group ${smallHeight} flex-row items-center justify-center gap-1.5 px-3 ${hover("hover:bg-hover")} aria-checked:bg-selected ${focusRing}`}
            style={{ borderRadius: concentric(token("radius-control"), trackInset) }}
          >
            <If when={option().icon}>{(icon) => <Icon icon={icon()} size={iconSize.inline} class="text-muted-foreground group-checked:text-foreground" />}</If>
            <Text class={`${type.label} text-muted-foreground group-checked:font-medium group-checked:text-foreground`}>{option().label}</Text>
          </Radio>
        )}
      </Each>
    </RadioGroup>
  );
}
