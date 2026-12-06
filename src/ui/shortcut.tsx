// A shortcut as the system writes it (`keymap.label`), drawn as keys, so it
// reads as a chord and not as a stray character at a row's end ("Ctrl+,"):
// macOS writes its modifiers as symbols run together, one key (⌘,); Windows
// and Linux name each key, joined by "+", each a key of its own (Ctrl ,). A
// terminal's Cells keep no border so small: there the keys are words a space
// apart.
import { Text, View } from "nsh";

/** The keys of `label` (`keymap.label`'s), split at each "+" that joins two (a "+" key itself stays). */
const keysOf = (label: string) => label.split(/\+(?=.)/);

export const Shortcut = (props: { label: string }) => (
  <View accessibilityLabel={props.label} class="flex-row items-center gap-0.5">
    <Each of={keysOf(props.label)}>
      {(key) => (
        <View class="min-w-4 items-center rounded-sm border border-border px-1">
          <Text class="text-xs text-faint">{key()}</Text>
        </View>
      )}
    </Each>
  </View>
);
