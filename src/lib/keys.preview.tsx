// Test-only app (src/lib/keys.test.tsx): Koi's keymap with a table loaded over it, as the user's keymap file loads.
// "Rebind" makes Mod+P run the palette's action and Mod+K run nothing; "Break" loads a table NSH refuses.
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { messageOf } from "./errors";
import { keyOf, labelOf, loadKeymap, onAction } from "./keys";

const ran = signal(0);
const loaded = signal("nothing");
onAction("koi::Palette", () => ran.update((count) => count + 1));

const load = (table: unknown) => {
  try {
    loadKeymap(JSON.stringify(table));
    loaded.set("loaded");
  } catch (error) {
    loaded.set(`refused: ${messageOf(error)}`);
  }
};

mount(() => (
  <View class="flex-1 gap-2 p-4">
    <Text>{`Palette ran ${ran()}`}</Text>
    <Text>{`Palette key ${keyOf("koi::Palette")} ${labelOf("koi::Palette")}`}</Text>
    <Text>{`Table ${loaded()}`}</Text>
    <Button onPress={() => load([{ bindings: { "mod+p": "koi::Palette", "mod+k": null } }])}>Rebind</Button>
    <Button onPress={() => load([{ bindings: { "mod+p": "koi::Palette", "mod+kk": "koi::Palette" } }])}>Break</Button>
  </View>
));
