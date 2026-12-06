// A test-only app: the session page over the echo harness (bills nothing), a
// prompt sent while it works queued (the follow-up setting), and beside it the
// plan panel once the session asks to open it.
import { mount, View } from "nsh";
import { createNavStack, NavStack } from "nsh/base";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { Session } from "../pages/session";
import { panelsOf, requested } from "../panels";
import { PlanPanel } from "../panels/plan";
import { setFollowUp } from "../settings";

setFollowUp("queue");
const host = createHost("preview", echoHarnesses);
const stack = createNavStack<string>([]);
host.createSession("/work").then((id) => stack.setRoutes([id]));
const plan = () => {
  const shown = requested();
  return shown && panelsOf(shown.host, shown.session).panels[shown.key]?.kind === "plan" ? shown.session : undefined;
};
mount(() => (
  <View class="flex-1 flex-row bg-background">
    <NavStack state={stack} class="flex-1">{(id) => <Session host={host} id={id} />}</NavStack>
    <If when={plan()}>
      {(session) => (
        <View class="w-96 border-l border-border">
          <PlanPanel host={host} session={session()} />
        </View>
      )}
    </If>
  </View>
));
