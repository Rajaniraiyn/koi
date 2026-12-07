// A session's conversation over the echo harness.
import { previewHost } from "../preview";
import { host as embedding, mount, signal, View } from "nsh";
import { Conversation } from "./conversation";
import { echoHarnesses } from "../harness/echo";
import { fakeSystem } from "../host/testing";

const host = previewHost({
  system: embedding.params.inMemory ? fakeSystem().system : undefined,
  harnesses: {
    ...echoHarnesses,
    "claude-code": { harness: { ...echoHarnesses["claude-code"].harness, supportsEffort: true } },
  },
});
const session = signal<string>();
host.createSession("/work").then(session.set);
mount(() => (
  <View class="flex-1 bg-background">
    <If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If>
  </View>
));
