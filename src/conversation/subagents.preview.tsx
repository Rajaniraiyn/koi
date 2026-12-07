// Echo-harness conversation beside the subagent panel the session last asked to open.
import { previewHost } from "../preview";
import { mount, signal, View } from "nsh";
import { Conversation } from "./conversation";
import { panelsIn, requested } from "../panels";
import { SubagentPanel } from "../panels/subagent";

const host = previewHost();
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
        <View accessibilityLabel="Subagent panel" class="w-96 border-l-(length:--hairline) border-border">
          <SubagentPanel host={host} workspace={shown().workspace} session={session()} panel={shown().panel} />
        </View>
      )}
    </If>
  </View>
));
