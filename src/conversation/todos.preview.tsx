// Echo-harness conversation with queued follow-ups, beside the plan panel once opened.
import { previewHost } from "../preview";
import { mount, signal, View } from "nsh";
import { Conversation } from "./conversation";
import { panelsIn, requested } from "../panels";
import { PlanPanel } from "../panels/plan";
import { setFollowUp } from "../theme/preferences";

setFollowUp("queue");
const host = previewHost();
const session = signal<string>();
host.createSession("/work").then(session.set);
const plan = () => {
  const shown = requested();
  return shown && panelsIn(shown.host, shown.workspace).panels[shown.key]?.kind === "plan" ? shown.workspace : undefined;
};
mount(() => (
  <View class="flex-1 flex-row bg-background">
    <View class="flex-1"><If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If></View>
    <If when={plan()}>
      {(workspace) => (
        <View class="w-96 border-l-(length:--hairline) border-border">
          <PlanPanel host={host} workspace={workspace()} session={session()} panel={{ kind: "plan" }} />
        </View>
      )}
    </If>
  </View>
));
