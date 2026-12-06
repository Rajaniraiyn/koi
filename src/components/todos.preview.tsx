// A test-only app: a session's conversation over the echo harness (bills nothing), a
// prompt sent while it works queued (the follow-up setting), and beside it the
// plan panel once the session asks to open it.
import { mount, signal, View } from "nsh";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { Conversation } from "../pages/session";
import { panelsOf, requested } from "../panels";
import { PlanPanel } from "../panels/plan";
import { setFollowUp } from "../settings";

setFollowUp("queue");
const host = createHost("preview", echoHarnesses);
const session = signal<string>();
host.createSession("/work").then(session.set);
const plan = () => {
  const shown = requested();
  return shown && panelsOf(shown.host, shown.session).panels[shown.key]?.kind === "plan" ? shown.session : undefined;
};
mount(() => (
  <View class="flex-1 flex-row bg-background">
    <View class="flex-1"><If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If></View>
    <If when={plan()}>
      {(session) => (
        <View class="w-96 border-l border-border">
          <PlanPanel host={host} session={session()} />
        </View>
      )}
    </If>
  </View>
));
