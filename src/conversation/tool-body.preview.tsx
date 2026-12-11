// Test-only app: one command call whose output the store kept apart (`ToolBody`). It holds a preview, which draws at once;
// opening the row asks the host for the whole output (here after a moment), which then draws in its place.
import { mount, View } from "nsh";
import { Window } from "nsh/desktop";
import type { ToolPart } from "../host/messages";
import { previewHost } from "../preview";
import { ToolScope } from "./scope";
import { ToolRow } from "./tool-row";

const host = previewHost();
const preview = `compiling\n… 90000 bytes left out …\nlinking`;
const whole = `compiling\n${"step\n".repeat(20)}THE WHOLE OUTPUT IS IN\nlinking`;
const part: ToolPart = {
  type: "tool-bash", toolCallId: "make", state: "output-available", input: { command: "make all" },
  output: { stdout: preview, stderr: "", interrupted: false },
  body: { bytes: 90_000, message: "reply", part: 0 },
};
host.body = async () => {
  await new Promise((resolve) => setTimeout(resolve, 300));
  return { stdout: whole, stderr: "", interrupted: false };
};

mount(() => (
  <Window id="main" title="Koi">
    <View class="flex-1 bg-background p-4">
      <ToolScope.Provider value={{ host, session: "s" }}>
        <ToolRow part={part} onApprove={() => {}} />
      </ToolScope.Provider>
    </View>
  </Window>
));
