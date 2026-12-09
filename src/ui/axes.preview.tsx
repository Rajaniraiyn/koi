// Test-only app: the three axes on one screen (src/ui/space.test.tsx, src/lib/input.test.tsx). The layout follows the
// room (stacked or side by side, the window's classes, and a Region's own), the target tokens and hover follow the input
// in use.
import { keymap, Text, View, mount, token } from "nsh";
import { coarse, direct, hardwareKeyboard, hovering, inputListeners, keyboardKnown, pointer } from "../lib/input";
import "../app/theme";
import { Button } from "nsh/base";
import { control } from "./scale";
import { Region, rightToLeft, room, short, stacked, structure, windowClass } from "./space";

// A shortcut, as the app's (on iOS and Android only a hardware keyboard fires one).
keymap.bind("mod+k", () => {});

function Width() {
  const space = room();
  return <Text testID="region">{`region ${space().width === "compact" ? "compact" : "regular"}`}</Text>;
}

function Main() {
  return (
    <View testID="main" class="flex-1 gap-2 p-4">
      <Text>{stacked() ? "stacked" : "side by side"}</Text>
      <Text>{short() ? "short" : "tall"}</Text>
      <Text>{`window ${windowClass().width} by ${windowClass().height}`}</Text>
      <Text>{`structure ${structure()}`}</Text>
      <Text>{rightToLeft() ? "right to left" : "left to right"}</Text>
      <Text>{`pointer ${pointer()}`}</Text>
      <Text>{hovering() ? "hovers" : "no hover"}</Text>
      <Text>{coarse() ? "coarse" : "fine"}</Text>
      <Text>{direct() ? "direct" : "indirect"}</Text>
      <Text>{hardwareKeyboard() ? "hardware keyboard" : "soft keyboard"}</Text>
      <Text>{keyboardKnown() ? "keyboard known" : "no keyboard yet"}</Text>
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
