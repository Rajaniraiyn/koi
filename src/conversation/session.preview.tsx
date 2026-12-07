// A session's conversation over the echo harness.
import { previewHost } from "../preview";
import { mount, signal, View } from "nsh";
import { Conversation } from "./conversation";

const host = previewHost();
const session = signal<string>();
host.createSession("/work").then(session.set);
mount(() => (
  <View class="flex-1 bg-background">
    <If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If>
  </View>
));
