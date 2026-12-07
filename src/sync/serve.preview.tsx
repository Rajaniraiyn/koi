// A desktop Koi on the echo harness, served on the network for a phone to pair with: no real agent runs.
// It opens one workspace with two finished sessions, and shows (and logs) its address and pairing code.
import { effect, mount, Text, View } from "nsh";
import { homedir } from "os";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { pairUrl } from "../host/pairing";
import { listen } from "./pairing-server";

// The home folder: there on every desktop, and the echo harness only reads it.
const workspace = homedir();
const host = createHost("preview", "Echo desk", echoHarnesses);
const { pairing } = listen(host);

void (async () => {
  await host.addWorkspace(workspace);
  for (const prompt of ["Summarize the README", "List the open TODOs in src"]) {
    const id = await host.createSession(workspace);
    await host.send(id, prompt);
  }
})();

effect(() => {
  const now = pairing();
  if (now) console.log(`pairing ${now.address} ${now.code} ${pairUrl(now)}`);
});

mount(() => (
  <View class="flex-1 items-center justify-center gap-2 bg-background">
    <Text class="text-sm text-muted-foreground">Echo desk, served for pairing</Text>
    <Text testID="address" class="text-lg font-semibold text-foreground">{pairing()?.address ?? "Starting…"}</Text>
    <Text testID="code" class="font-mono text-3xl tracking-widest text-foreground">{pairing()?.code ?? ""}</Text>
  </View>
));
