// A test-only app: a session's conversation over the echo harness (bills nothing), and
// beside it the subagent panel the session last asked to open.
import { mount, signal, View } from "nsh";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { Conversation } from "./conversation";
import { panelsIn, requested } from "../panels";
import { SubagentPanel } from "../panels/subagent";

const host = createHost("preview", "preview", echoHarnesses);
const session = signal<string>();
host.createSession("/work").then(session.set);
const subagent = () => {
  const shown = requested();
  const panel = shown && panelsIn(shown.host, shown.workspace).panels[shown.key];
  return shown && panel?.kind === "subagent" ? { workspace: shown.workspace, panel } : undefined;
};
mount(() => (
  <View class="flex-1 flex-row bg-background">
    <View class="flex-1"><If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If></View>
    <If when={subagent()}>
      {(shown) => (
        <View accessibilityLabel="Subagent panel" class="w-96 border-l border-border">
          <SubagentPanel host={host} workspace={shown().workspace} session={session()} panel={shown().panel} />
        </View>
      )}
    </If>
  </View>
));
