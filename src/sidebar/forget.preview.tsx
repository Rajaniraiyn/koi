// Test app: the sidebar's machine list as `Machines` keys it, over a real registry reaching two Koi hosts (Echo is
// down, the desk is up); a button forgets Echo.
import { mount, signal, View } from "nsh";
import { createHost } from "../host";
import { echoHarnesses } from "../harness/echo";
import { Button } from "../ui/button";
import { list } from "../ui/row";
import { type Channel, serve } from "../sync";
import type { Machine, MachineEntry } from "../sync/machine";
import { loopback } from "../sync/loopback";
import { createRegistry } from "../sync/registry";
import { koiTransport } from "../sync/transports";
import { MachineSection } from "./rows";

const desk = createHost("desk", "Desk", echoHarnesses);
await desk.addWorkspace("/home/desk/api");
await desk.send(await desk.createSession("/home/desk/api"), "/rename Desk session");

async function open(address: string): Promise<Channel> {
  if (address !== "desk:1") throw new Error(`Could not reach ${address}`);
  const [here, there] = loopback();
  serve(desk, here, () => "token");
  return there;
}

const kept = signal<Machine[]>([
  { id: "echo", kind: "koi", name: "Echo", routes: [{ via: "lan", address: "echo:1" }], token: "token" },
  { id: "desk", kind: "koi", name: "Desk", routes: [{ via: "lan", address: "desk:1" }], token: "token" },
]);
const registry = createRegistry({
  store: Object.assign(() => kept(), { set: (next: Machine[]) => kept.set(next), loaded: Promise.resolve() }),
  transports: {
    koi: koiTransport({ lan: open, ssh: () => Promise.reject(new Error("no ssh")), here: () => Promise.reject(new Error("no here")) }),
    ssh: { available: false, reach: () => Promise.reject(new Error("no ssh")) },
  },
  delay: () => 60_000,
});

// As `machineList` does.
const entries = (): MachineEntry[] => {
  const states = registry.states();
  return registry.machines().map((machine) => ({ id: machine.id, kind: "koi", name: states[machine.id]?.host?.name ?? machine.name, state: states[machine.id] ?? {} }));
};

mount(() => (
  <View class="flex-1 bg-background">
    <Button variant="secondary" label="Forget Echo machine" onPress={() => void registry.forget("echo")} />
    <View class={`w-72 gap-5 ${list.inset}`}>
      <Each of={entries()} key={(machine) => machine.id}>{(machine) => <MachineSection machine={machine()} named={kept().length > 1} />}</Each>
    </View>
  </View>
));
