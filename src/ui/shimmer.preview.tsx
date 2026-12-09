// Test app: live labels shimmering (`Shimmer`) as a turn shows them, beside the same labels at rest; "Stop" ends them.
// Five are live at once, so the last two stay plain (`most`).
import "../app/theme";
import { mount, signal, Text, View } from "nsh";
import { Button } from "./button";
import { Spinner } from "./spinner";
import { Shimmer } from "./shimmer";

const live = signal(true);
const labels = ["Working for 12s", "Thinking", "Run the checks", "Read src/app/shell.tsx", "Search the workspace"];

mount(() => (
  <View class="flex-1 gap-3 bg-background p-6">
    <Button label={live() ? "Stop" : "Start"} onPress={() => live.set(!live())} />
    <Each of={labels}>
      {(label) => (
        <View class="flex-row items-center gap-2">
          <Spinner />
          <Shimmer live={live()}>
            <Text class="text-sm text-muted-foreground">{label()}</Text>
          </Shimmer>
        </View>
      )}
    </Each>
    <Text class="text-sm text-muted-foreground">At rest: no shimmer</Text>
  </View>
));
