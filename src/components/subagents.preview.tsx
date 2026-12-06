// A test-only app: the session page over the echo harness (bills nothing), and
// beside it the subagent panel the session last asked to open.
import { mount, View } from "nsh";
import { createNavStack, NavStack } from "nsh/base";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { Session } from "../pages/session";
import { panelsOf, requested } from "../panels";
import { SubagentPanel } from "../panels/subagent";

const host = createHost("preview", echoHarnesses);
const stack = createNavStack<string>([]);
host.createSession("/work").then((id) => stack.setRoutes([id]));
const subagent = () => {
  const shown = requested();
  const panel = shown && panelsOf(shown.host, shown.session).panels[shown.key];
  return shown && panel?.kind === "subagent" ? { session: shown.session, panel } : undefined;
};
mount(() => (
  <View class="flex-1 flex-row bg-background">
    <NavStack state={stack} class="flex-1">{(id) => <Session host={host} id={id} />}</NavStack>
    <If when={subagent()}>
      {(shown) => (
        <View accessibilityLabel="Subagent panel" class="w-96 border-l border-border">
          <SubagentPanel host={host} session={shown().session} panel={shown().panel} />
        </View>
      )}
    </If>
  </View>
));
