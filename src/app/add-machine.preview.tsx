// A test-only app: the Add machine dialog, open, over fake calls that bill and reach nothing. `devbox` runs Koi, any
// other SSH destination does not; `broken` fails to be probed. Every call it makes is listed on the page.
import { previewHost } from "../preview";
import { mount, signal, Text, View } from "nsh";
import { AddMachineDialog, type MachineCalls } from "./add-machine";
import { inputListeners } from "../lib/input";
import { pairingDialog } from "./nav";
import { Button } from "../ui/button";

const log = signal<string[]>([]);
const said = (call: string) => log.update((all) => [...all, call]);
const host = previewHost({ name: "added" });

const calls: MachineCalls = {
  pair: async (address, code) => {
    said(`pair ${address} ${code}`);
    if (address.startsWith("bad")) throw new Error("That code is not right");
    if (address === "slow:1") await new Promise<void>((resolve) => setTimeout(resolve, 1000));
    return host;
  },
  sshTargets: async () => ["devbox", "build@ci"],
  probeSsh: async (target) => (said(`probe ${target}`), target === "broken" ? Promise.reject(new Error("Could not reach broken")) : { koi: target === "devbox" }),
  addSsh: async (target, mode) => (said(`add ${target} ${mode}`), host),
};

pairingDialog.set("connect");
mount(() => (
  <View class="flex-1 bg-background" {...inputListeners}>
    <Text>{`calls: ${log().join("; ")}`}</Text>
    <Text>{pairingDialog() ? "open" : "closed"}</Text>
    <Button label="Reopen" accessibilityLabel="Reopen" onPress={() => pairingDialog.set("connect")} />
    <AddMachineDialog calls={calls} />
  </View>
));
