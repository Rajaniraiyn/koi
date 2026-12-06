// Test-only app: the launcher of a session (wide) and of the bare workspace (narrow), over the echo harness.
// "Tools" and "Agents" run turns that give it files and subagents to suggest.
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import type { Panel } from "./index";
import { offers } from "./kinds";
import { Launcher } from "./launcher";

const host = createHost("studio", "studio", echoHarnesses);
const session = signal<string>();
host.createSession("/work").then(session.set);
const opened = signal<Panel>();
const said = () => {
  const panel = opened();
  if (!panel) return "nothing";
  const { id: _, ...rest } = { id: "", ...panel };
  return JSON.stringify(rest);
};

const run = (text: string) => () => void host.send(session() ?? "", text);

mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row items-center gap-2 p-1">
      <Button onPress={run("/tools")} class="px-2"><Text class="text-sm text-foreground">Tools</Text></Button>
      <Button onPress={run("/agents")} class="px-2"><Text class="text-sm text-foreground">Agents</Text></Button>
      <Text class="text-sm text-foreground">{`Opened: ${said()}`}</Text>
    </View>
    <View class="flex-1 flex-row">
      <View testID="wide" class="flex-1 border-(length:--hairline) border-border">
        <If when={session()}>{(id) => <Launcher host={host} workspace="/work" session={id()} offers={offers()} onOpen={opened.set} />}</If>
      </View>
      <View testID="narrow" class="w-80 border-(length:--hairline) border-border">
        <Launcher host={host} workspace="/work" offers={offers()} onOpen={opened.set} />
      </View>
    </View>
  </View>
));
