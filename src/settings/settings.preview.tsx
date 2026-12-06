// A test-only app: Settings on its own, opened at Appearance, over a host whose
// agent is the echo harness (bills nothing). On a phone, the list of pages in
// a stack, each pushed over it as the shell pushes it.
import { mount, View } from "nsh";
import { NavStack } from "nsh/base";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { sidebar } from "../app/nav";
import { settingsOpen, settingsSection } from "../app/nav";
import { Settings } from "./settings";
import { phone } from "../lib/platform";

createHost("preview", "preview", echoHarnesses);
settingsSection.set("appearance");
settingsOpen.set(true);
mount(() => (
  <View class="flex-1 bg-background">
    {phone ? <NavStack state={sidebar} class="flex-1">{(route) => <Settings section={route.name === "settings" ? route.section : undefined} />}</NavStack> : <Settings />}
  </View>
));
