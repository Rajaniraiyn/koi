// A test-only app: the sidebar's rows for a Koi that forgot this device. Its saved token is refused by a Koi served on
// a pretend network (the echo harness's: bills nothing), so the machine is `unpaired`; beside it, the dialog its
// "Pair again" opens.
import { mount, signal, View } from "nsh";
import { ConnectDialog } from "../app/pairing";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { loopback, serve } from "../sync";
import type { Machine, MachineEntry } from "../sync/machine";
import { createRegistry } from "../sync/registry";
import { koiTransport } from "../sync/transports";
import { list } from "../ui/row";
import { MachineSection } from "./rows";

const desk = createHost("desk", "desk", echoHarnesses);
const nowhere = () => Promise.reject(new Error("Only the network here"));
const kept = signal<Machine[]>([{ id: "lan:desk:1", kind: "koi", name: "desk:1", routes: [{ via: "lan", address: "desk:1" }], token: "stale" }]);
const registry = createRegistry({
  store: Object.assign(() => kept(), { set: kept.set, loaded: Promise.resolve() }),
  transports: {
    koi: koiTransport({
      async lan() {
        const [here, there] = loopback();
        // The desk takes only a fresh code: the token this device kept is one it no longer knows.
        serve(desk, here, (secret) => (secret === "424242" ? "token" : undefined));
        return there;
      },
      ssh: nowhere,
      here: nowhere,
    }),
    ssh: { available: false, reach: nowhere },
  },
  delay: () => 5,
});
const machines = (): MachineEntry[] =>
  registry.machines().map((machine): MachineEntry => {
    const state = registry.states()[machine.id] ?? {};
    return { id: machine.id, kind: machine.kind, name: state.host?.name ?? machine.name, where: "desk:1", state };
  });

mount(() => (
  <View class={`flex-1 bg-background ${list.inset}`}>
    <Each of={machines()} key={(machine) => machine.id}>
      {(machine) => <MachineSection machine={machine()} />}
    </Each>
    <ConnectDialog />
  </View>
));
