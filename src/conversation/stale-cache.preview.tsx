// The suggestion to compact once the provider's prompt cache expired, with what it reads toggled: the harness, a running
// turn, the setting, and the cache. The host is the echo's with a session whose cache expired long ago; compacting is counted.
import { previewHost } from "../preview";
// The app loads the conversation first: its modules import each other in that order.
import "./conversation";
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { Host } from "../host";
import { setStaleCache, staleCache } from "../theme/preferences";
import { StaleCache } from "./stale-cache";

const desk = previewHost();
const agent = signal<"claude-code" | "opencode">("claude-code");
const running = signal(false);
const tokens = signal(250_000);
const calls = signal(0);
const expired = Date.now() - 3 * 3_600_000;
/** Each turn writes a new expiry. */
const turns = signal(0);
const host: Host = {
  ...desk,
  sessions: () => desk.sessions().map((session) => ({ ...session, agent: agent(), status: running() ? "streaming" : "ready", cache: { expiresAt: expired + turns(), tokens: tokens() } })),
  compact: async () => void calls.update((count) => count + 1),
};
const session = signal<string>();
void desk.createSession("/work").then(session.set);

mount(() => (
  <View class="flex-1 gap-4 bg-background p-4">
    <View class="flex-row flex-wrap gap-2">
      <Button onPress={() => agent.set(agent() === "claude-code" ? "opencode" : "claude-code")}><Text class="text-foreground">{`harness ${agent()}`}</Text></Button>
      <Button onPress={() => running.update((on) => !on)}><Text class="text-foreground">{running() ? "turn running" : "turn idle"}</Text></Button>
      <Button onPress={() => setStaleCache({ suggest: !staleCache().suggest })}><Text class="text-foreground">{staleCache().suggest ? "setting on" : "setting off"}</Text></Button>
      <Button onPress={() => turns.update((count) => count + 1)}><Text class="text-foreground">{`turns ${turns()}`}</Text></Button>
      <Button onPress={() => tokens.set(tokens() === 250_000 ? 90_000 : 250_000)}><Text class="text-foreground">{`context ${tokens()}`}</Text></Button>
    </View>
    <If when={session()}>{(id) => <StaleCache host={host} session={id()} />}</If>
    <Text class="text-foreground">{`compacted: ${calls()}`}</Text>
  </View>
));
