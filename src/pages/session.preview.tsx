// A test-only app: the session page over a host whose agent is the echo harness (bills nothing).
import { mount, View } from "nsh";
import { createNavStack, NavStack } from "nsh/base";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { Session } from "./session";

const host = createHost("preview", echoHarnesses);
const stack = createNavStack<string>([]);
host.createSession("/work").then((id) => stack.setRoutes([id]));
mount(() => (
  <View class="flex-1 bg-background">
    <NavStack state={stack} class="flex-1">{(id) => <Session host={host} id={id} />}</NavStack>
  </View>
));
