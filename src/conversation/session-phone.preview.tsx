// A phone's view of a session: a mirror over a channel with a phone network's delay, of an echo host whose session
// already has a dozen turns (`/tools`, folded), so it scrolls. Every turn the phone starts reaches it a round trip later.
import { previewHost } from "../preview";
import { mount, signal, View } from "nsh";
import { type Host } from "../host";
import { type Channel, connect, serve } from "../sync";
import { loopback } from "../sync/loopback";
import { Conversation } from "./conversation";

/** `channel` with a phone network's delay on what it sends; equal delays keep the order. */
const delayed = (channel: Channel, ms = 40): Channel => ({ ...channel, send: (text) => void setTimeout(() => channel.send(text), ms) });

const host = previewHost({ name: "desk" });
const [here, there] = loopback();
serve(host, delayed(here), () => "token");
const phone = signal<{ mirror: Host; id: string }>();
const idle = (id: string) =>
  new Promise<void>((resolve) => {
    const look = () => (host.chat(id).status === "ready" ? resolve() : setTimeout(look, 10));
    look();
  });

host.createSession("/work").then(async (id) => {
  for (let turn = 0; turn < 12; turn++) {
    await host.send(id, "/tools");
    await idle(id);
  }
  phone.set({ mirror: await connect(delayed(there), "token"), id });
});

mount(() => (
  <View class="flex-1 bg-background">
    <If when={phone()}>{(shown) => <Conversation host={shown().mirror} id={shown().id} />}</If>
  </View>
));
