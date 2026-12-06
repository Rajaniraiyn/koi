// A test-only app: a session on a mirrored host whose connection the test drops, gives up on and brings back, as a
// phone's to a desktop that went away. The agent is the echo harness (bills nothing).
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { type Channel, connect, loopback, type Mirror, serve } from "../sync";
import { Conversation } from "./conversation";

const host = createHost("desk", "desk", echoHarnesses);
let server: Channel | undefined;
const link = () => {
  const [here, there] = loopback();
  serve(host, here, () => "token");
  server = here;
  return there;
};
const shown = signal<{ mirror: Mirror; id: string }>();
const bringBack = () => {
  const mirror = shown()?.mirror;
  mirror?.setRetrying(true);
  void mirror?.reconnect(link());
};
host.createSession("/work").then(async (id) => {
  const mirror = await connect(link(), "token", { retry: bringBack });
  shown.set({ mirror, id });
});
mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row">
      <Button accessibilityLabel="Drop the connection" class="p-2" onPress={() => server?.close()}>
        <Text>Drop</Text>
      </Button>
      <Button accessibilityLabel="Give up" class="p-2" onPress={() => shown()?.mirror.setRetrying(false)}>
        <Text>Give up</Text>
      </Button>
      <Button accessibilityLabel="Bring it back" class="p-2" onPress={bringBack}>
        <Text>Back</Text>
      </Button>
    </View>
    <If when={shown()}>{(each) => <Conversation host={each().mirror} id={each().id} />}</If>
  </View>
));
