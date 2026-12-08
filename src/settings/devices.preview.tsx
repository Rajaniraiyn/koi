// Test app: the machines Settings lists, as a desktop that runs agents sees them: this one, a paired Koi online and one
// offline, one that forgot this device, and one reached over plain SSH. Only the paired Koi offer delegation. The
// policy is a fake kept here (`LocalHost.delegation`'s shape), shown as text for the tests; with `host.params.agentless`
// the device runs no agents (a phone, the web), so it has none and no machine offers it. Echo hosts only.
import { previewHost } from "../preview";
import { host, mount, Scroll, signal, Text } from "nsh";
import type { Access } from "../harness/access";
import { inputListeners } from "../lib/input";
import { entryOf } from "../sidebar/machine";
import type { MachineEntry } from "../sync/machine";
import { Section } from "./parts";
import { MachineRow } from "./system";

const policy = signal<Record<string, Access>>({});
const clones = signal(false);
const autoRemove = signal(true);
const delegation = {
  cloneCheckouts: () => clones(),
  setCloneCheckouts: (on: boolean) => clones.set(on),
  autoRemoveClean: () => autoRemove(),
  setAutoRemoveClean: (on: boolean) => autoRemove.set(on),
  access: (machine: string): Access | undefined => policy()[machine],
  setAccess(machine: string, access?: Access) {
    const { [machine]: _, ...rest } = policy();
    policy.set(access ? { ...rest, [machine]: access } : rest);
  },
};

const machines: MachineEntry[] = [
  entryOf(previewHost({ name: "This Mac" }), "this"),
  entryOf(previewHost({ name: "Studio" }), "koi"),
  { id: "mini", kind: "koi", name: "Mini", state: { error: "Connection refused" } },
  { id: "old", kind: "koi", name: "Old", state: { unpaired: true } },
  { id: "ssh:box", kind: "ssh", name: "box", where: "box", state: {} },
];

mount(() => (
  <Scroll class="flex-1 bg-background" contentClass="gap-4 p-4" {...inputListeners}>
    <Section title="Machines">
      <Each of={machines} key={(machine) => machine.id}>
        {(machine) => <MachineRow machine={machine()} delegation={host.params.agentless ? undefined : delegation} />}
      </Each>
    </Section>
    <Text>{`Policy: ${JSON.stringify(policy())}`}</Text>
    <Text>{`Clone checkouts: ${clones() ? "on" : "off"}`}</Text>
  </Scroll>
));
