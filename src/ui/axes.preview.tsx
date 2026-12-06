// Test-only app: the three axes on one screen (src/ui/space.test.tsx, src/lib/input.test.tsx). The layout follows the
// room (stacked or side by side, and a Region's own), the target tokens and hover follow the input in use.
import { keymap, Text, View, mount, token } from "nsh";
import { coarse, hardwareKeyboard, hover, inputListeners, noteKey, pointer } from "../lib/input";
import "../settings/preferences";
import { Button } from "nsh/base";
import { control } from "./scale";
import { compact, Region, short, stacked } from "./space";

// The app's shortcut runner reports each shortcut as a hardware key (on iOS and Android only a hardware keyboard fires one).
keymap.bind("mod+k", noteKey);

function Width() {
  const inCompact = compact();
  return <Text testID="region">{inCompact() ? "region compact" : "region regular"}</Text>;
}

function Main() {
  return (
    <View testID="main" class="flex-1 gap-2 p-4">
      <Text>{stacked() ? "stacked" : "side by side"}</Text>
      <Text>{short() ? "short" : "tall"}</Text>
      <Text>{`pointer ${pointer()}`}</Text>
      <Text>{hover() ? "hovers" : "no hover"}</Text>
      <Text>{coarse() ? "coarse" : "fine"}</Text>
      <Text>{hardwareKeyboard() ? "hardware keyboard" : "soft keyboard"}</Text>
      <Text>{`control ${token("control")}`}</Text>
      {/* The window's `medium:` breakpoint as a class, beside `stacked()`'s hysteretic class (src/ui/space.test.tsx). */}
      <View class="hidden medium:flex">
        <Text>medium room</Text>
      </View>
      <Button testID="target" accessibilityLabel="Target" class={`${control} items-center justify-center rounded-(--radius-control) bg-primary px-3`}>
        <Text class="text-primary-foreground">Go</Text>
      </Button>
      <Region testID="narrow-region" class="w-72">
        <Width />
      </Region>
      <Width />
    </View>
  );
}

mount(() => (
  <View class="flex-1 flex-row bg-background" {...inputListeners}>
    <If when={!stacked()}>
      <View testID="sidebar" class="w-(--sidebar-width) bg-sidebar">
        <Text>Sessions</Text>
      </View>
    </If>
    <Main />
  </View>
));
