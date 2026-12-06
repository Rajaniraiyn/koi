// A test-only app: one session shown twice, by its host and by a mirror of it (as a phone would), the mirror opened
// mid-turn. The agent is the slow harness (bills nothing).
import { mount, signal, View } from "nsh";
import { slowHarnesses } from "../harness/echo";
import { createHost, type Host } from "../host";
import { connect, loopback, serve } from "../sync";
import { Conversation } from "./conversation";

const host = createHost("preview", "preview", slowHarnesses(400, 25));
const [here, there] = loopback();
serve(host, here, () => "token");
const desk = signal<string>();
const phone = signal<{ mirror: Host; id: string }>();
host.createSession("/work").then(async (id) => {
  desk.set(id);
  await host.send(id, "go");
  const mirror = await connect(there, "token");
  setTimeout(() => phone.set({ mirror, id }), 2300);
});
mount(() => (
  <View class="flex-1 flex-row bg-background">
    <View testID="desk" class="flex-1"><If when={desk()}>{(id) => <Conversation host={host} id={id()} />}</If></View>
    <View testID="phone" class="flex-1"><If when={phone()}>{(shown) => <Conversation host={shown().mirror} id={shown().id} />}</If></View>
  </View>
));
