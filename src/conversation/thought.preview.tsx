// Test-only app: a thought's row while it streams and once it is done (the same row for every harness's reasoning).
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import "../app/theme";
import { StepRow } from "./work";

const state = signal<"streaming" | "done">("streaming");

mount(() => (
  <View class="flex-1 gap-2 bg-background p-4">
    <StepRow step={{ type: "reasoning", text: "Looking at the tests first.", state: state() }} id="thought-1" onApprove={() => {}} />
    <Button accessibilityLabel="Finish thinking" onPress={() => state.set("done")}>
      <Text class="text-sm text-foreground">Finish</Text>
    </Button>
  </View>
));
