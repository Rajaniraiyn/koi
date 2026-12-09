// Test-only app: two contained parts side by side, one that throws until it is told to stop.
import "../app/theme";
import { mount, signal, Text, View } from "nsh";
import { Contained } from "./error-boundary";

const broken = signal(true);
function Fragile() {
  if (broken()) throw new Error("bad render");
  return <Text>Fragile part</Text>;
}

mount(() => (
  <View class="flex-1 gap-4 bg-background p-6">
    <Contained what="This panel">
      <Fragile />
    </Contained>
    <Contained what="This turn">
      <Text>Healthy part</Text>
    </Contained>
    <Text onPress={() => broken.set(false)}>Mend</Text>
  </View>
));
