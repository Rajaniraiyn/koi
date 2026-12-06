// A session's conversation over the echo harness.
import { mount, signal, View } from "nsh";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { Conversation } from "./conversation";

const host = createHost("preview", "preview", echoHarnesses);
const session = signal<string>();
host.createSession("/work").then(session.set);
mount(() => (
  <View class="flex-1 bg-background">
    <If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If>
  </View>
));
