// Test baseline for `nav.test.tsx`: the conversation's page alone, with no shell round it (no stack, drawer or sidebar),
// over the same echo machine, so what a resize costs the shell is what the app costs over this.
import { mount, View } from "nsh";
import { previewHost } from "../preview";
import { openSession } from "./nav";
import { Workspace } from "./workspace";

const host = previewHost();
host.addWorkspace("/work");
openSession(host, await host.createSession("/work"));
mount(() => (
  <View class="flex-1">
    <Workspace />
  </View>
));
