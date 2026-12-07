// Test app: the feedback events fired by buttons, Sounds switched by one, and a wait whose phase shows as text.
import "../app/theme";
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { feedback, waitPhase } from "./feedback";
import { setSounds, sounds } from "../theme/preferences";
import { Waiting } from "../panels/parts";

const pending = signal(false);

function App() {
  const phase = waitPhase(pending);
  const press = (label: string, run: () => void) => (
    <Button accessibilityLabel={label} onPress={run}>
      <Text>{label}</Text>
    </Button>
  );
  return (
    <View class="flex-1 gap-2 bg-background p-4">
      {press("Sounds", () => setSounds(!sounds()))}
      {press("Finished out of sight", () => feedback.turnFinished({ watching: false }))}
      {press("Finished on screen", () => feedback.turnFinished({ watching: true }))}
      {press("Needs approval out of sight", () => feedback.approvalNeeded({ watching: false }))}
      {press("Failed out of sight", () => feedback.turnFailed({ watching: false }))}
      {press("Wait", () => pending.set(!pending()))}
      <Text>{`Sounds: ${sounds() ? "on" : "off"}`}</Text>
      <Text>{`Phase: ${phase()}`}</Text>
      <View testID="waiting" class="h-60">
        <Waiting phase={phase()} title="Opening…" onRetry={() => pending.set(false)} />
      </View>
    </View>
  );
}

mount(() => <App />);
