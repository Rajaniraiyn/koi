// A test-only app: the sidebar's rows for a paired machine that forgot this device. Its saved token is refused by a
// Koi served on a pretend network (the echo harness's: bills nothing), so the machine is `unpaired`; beside it, the
// connect dialog its "Pair again" opens.
import { mount, signal, View } from "nsh";
import { ConnectDialog } from "../app/pairing";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { loopback, serve } from "../sync";
import { type Pairing, pairedMachines } from "../sync/paired";
import { list } from "../ui/row";
import { PendingMachine } from "./rows";

const desk = createHost("desk", echoHarnesses);
const kept = signal<Pairing[]>([{ address: "desk:1", token: "stale" }]);
const paired = pairedMachines({
  async open() {
    const [here, there] = loopback();
    // The desk takes only a fresh code: the token this device kept is one it no longer knows.
    serve(desk, here, (secret) => (secret === "424242" ? "token" : undefined));
    return there;
  },
  store: Object.assign(() => kept(), { set: kept.set, loaded: Promise.resolve() }),
  delay: () => 5,
});
const machines = () => paired.pairings().map(({ address }) => ({ address, ...paired.remotes()[address] }));

mount(() => (
  <View class={`flex-1 bg-background ${list.inset}`}>
    <Each of={machines()} key={(machine) => machine.address}>
      {(machine) => (
        <If when={!machine().host}>
          <PendingMachine machine={machine()} onForget={() => void paired.forget(machine().address)} />
        </If>
      )}
    </Each>
    <ConnectDialog />
  </View>
));
