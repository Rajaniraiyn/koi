// A test-only app: the Add machine dialog, open, over fake calls that bill and reach nothing. `devbox` runs Koi, any
// other SSH destination does not; `broken` fails to be probed. Every call it makes is listed on the page.
import { mount, signal, Text, View } from "nsh";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { AddMachineDialog, type MachineCalls } from "./add-machine";
import { pairingDialog } from "./nav";

const log = signal<string[]>([]);
const said = (call: string) => log.update((all) => [...all, call]);
const host = createHost("added", "added", echoHarnesses);

const calls: MachineCalls = {
  pair: async (address, code) => (said(`pair ${address} ${code}`), address.startsWith("bad") ? Promise.reject(new Error("That code is not right")) : host),
  sshTargets: async () => ["devbox", "build@ci"],
  probeSsh: async (target) => (said(`probe ${target}`), target === "broken" ? Promise.reject(new Error("Could not reach broken")) : { koi: target === "devbox" }),
  addSsh: async (target, mode) => (said(`add ${target} ${mode}`), host),
};

pairingDialog.set("connect");
mount(() => (
  <View class="flex-1 bg-background">
    <Text>{`calls: ${log().join("; ")}`}</Text>
    <Text>{pairingDialog() ? "open" : "closed"}</Text>
    <AddMachineDialog calls={calls} />
  </View>
));
