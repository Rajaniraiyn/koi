// Test app: the whole shell over one echo machine with two sessions, and a strip of buttons under it that choose them as
// the sidebar's rows do (`openSession`), so navigation is tested by what the stack does, never a real agent.
import { mount, View } from "nsh";
import { isAvailable as hasWindow, Window } from "nsh/desktop";
import { previewHost } from "../preview";
import { Button } from "../ui/button";
import { hiddenTitleBar } from "../ui/title-bar";
import { openSession } from "./nav";
import { App } from "./shell";

const host = previewHost();
host.addWorkspace("/work");
const first = await host.createSession("/work");
const second = await host.createSession("/work");
openSession(host, first);

const Probe = () => (
  <View class="flex-1">
    <View class="flex-1">
      <App />
    </View>
    <View class="flex-row">
      <Button label="Open first" onPress={() => openSession(host, first)} />
      <Button label="Open second" onPress={() => openSession(host, second)} />
    </View>
  </View>
);

mount(() =>
  hasWindow ? (
    <Window id="main" title="Koi" defaultSize={{ width: 1180, height: 760 }} titleBar={hiddenTitleBar()}>
      {Probe}
    </Window>
  ) : (
    <Probe />
  ),
);
