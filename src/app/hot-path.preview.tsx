// Test app: the whole shell over a machine whose agent streams one piece of a reply per press of "Chunk" (never a real
// agent), to count what a streamed chunk and a keystroke cost the app: `hot-path.test.tsx` reads the core's work counts
// around each. "Start" opens a turn on the shown session; "Idle" is a press that changes nothing, the baseline.
import { mount, signal, View } from "nsh";
import { isAvailable as hasWindow, Window } from "nsh/desktop";
import { hiddenTitleBar } from "../ui/title-bar";
import { Button } from "../ui/button";
import { steppedHarness } from "../harness/stepped";
import { previewHost } from "../preview";
import { openSession } from "./nav";
import { App } from "./shell";

const { harness: stepped, chunk, finish } = steppedHarness();

const host = previewHost({ harnesses: { "claude-code": { harness: stepped }, codex: { harness: stepped } } });
host.addWorkspace("/work");
const session = signal<string>();
void host.createSession("/work").then((id) => (session.set(id), openSession(host, id)));

const Shell = () => (
  <View class="flex-1 bg-background">
    <View class="flex-row">
      <Button label="Start" onPress={() => void host.send(session() ?? "", "stream")} />
      <Button label="Chunk" onPress={chunk} />
      <Button label="Finish" onPress={finish} />
      <Button label="Idle" onPress={() => {}} />
    </View>
    <App />
  </View>
);

mount(() =>
  hasWindow ? (
    <Window id="main" title="Koi" defaultSize={{ width: 1280, height: 860 }} titleBar={hiddenTitleBar()}>
      {Shell}
    </Window>
  ) : (
    <Shell />
  ),
);
