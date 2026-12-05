// A test-only app: one session whose agent is the echo harness (bills nothing),
// shown by its host and by a mirror of it (as a phone pairs with), for the
// links in its replies (`links.ts`), and the toasts that say what one did.
import { mount, signal, View } from "nsh";
import { echoHarnesses } from "./harness/echo";
import { createHost, type Host } from "./host";
import { Conversation } from "./pages/session";
import { connect, loopback, serve } from "./sync";
import { Toasts } from "./ui/toast";

const host = createHost("studio", echoHarnesses);
const [here, there] = loopback();
serve(host, here, () => "token");
const desk = signal<string>();
const phone = signal<{ mirror: Host; id: string }>();
host.createSession("/work/koi").then(async (id) => {
  desk.set(id);
  phone.set({ mirror: await connect(there, "token"), id });
});
mount(() => (
  <View class="flex-1 flex-row bg-background">
    <View testID="desk" class="flex-1"><If when={desk()}>{(id) => <Conversation host={host} id={id()} />}</If></View>
    <View testID="phone" class="flex-1"><If when={phone()}>{(shown) => <Conversation host={shown().mirror} id={shown().id} />}</If></View>
    <Toasts />
  </View>
));
