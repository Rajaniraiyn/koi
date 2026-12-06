import { Text, View } from "nsh";

// Split at each "+" that joins two keys; a "+" key itself stays.
const keysOf = (label: string) => label.split(/\+(?=.)/);

export const Shortcut = (props: { label: string }) => (
  <View accessibilityLabel={props.label} class="flex-row items-center gap-0.5">
    <Each of={keysOf(props.label)}>
      {(key) => (
        <View class="min-w-4 items-center rounded-sm border-(length:--hairline) border-border px-1">
          <Text class="text-xs text-faint">{key()}</Text>
        </View>
      )}
    </Each>
  </View>
);
