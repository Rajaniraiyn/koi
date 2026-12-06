// A test-only app: a new session on a machine where Claude Code is not signed in and Codex is not installed (the echo
// harness, reporting so; it bills nothing).
import { mount, View } from "nsh";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { Conversation } from "./conversation";

const unwell = (harness: (typeof echoHarnesses)["codex"]["harness"], health: Awaited<ReturnType<typeof harness.health>>, models = harness.models) => ({
  harness: { ...harness, health: async () => health, models },
});
const host = createHost("studio", "studio", {
  "claude-code": unwell(echoHarnesses["claude-code"].harness, { installed: true, signedIn: false, message: "Sign in" }),
  codex: unwell(echoHarnesses.codex.harness, { installed: false, message: "Install Codex" }, async () => []),
});
const id = await host.createSession("/work");
mount(() => (
  <View class="flex-1 bg-background">
    <Conversation host={host} id={id} />
  </View>
));
