// Test-only app: contained parts, one that throws until it is told to stop, in a wide box and in a narrow one (a dock, a
// phone), and a healthy one.
import "../app/theme";
import { mount, signal, Text, View } from "nsh";
import { Contained } from "./error-boundary";

const broken = signal(true);
function Fragile() {
  if (broken()) throw new Error("bad render: the panel's state could not be read back from its last session");
  return <Text>Fragile part</Text>;
}

mount(() => (
  <View class="flex-1 gap-4 bg-background p-6">
    <View accessibilityLabel="Wide part" class="w-170">
      <Contained what="This panel">
        <Fragile />
      </Contained>
    </View>
    <View accessibilityLabel="Narrow part" class="w-80">
      <Contained what="This dock">
        <Fragile />
      </Contained>
    </View>
    <Contained what="This turn">
      <Text>Healthy part</Text>
    </Contained>
    <Text onPress={() => broken.set(false)}>Mend</Text>
  </View>
));
