// A test-only app: the sidebar's list and Settings' machine list over the same machines, one of each kind and state
// (this one connected; a Koi offline, one that forgot this device, one still being reached; an SSH machine asking to
// sign in), so both places read the one status table.
import { mount, View } from "nsh";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import type { MachineEntry } from "../sync/machine";
import { Section } from "../settings/parts";
import { MachineRow } from "../settings/system";
import { list } from "../ui/row";
import { entryOf } from "./machine";
import { MachineSection } from "./rows";

const here = createHost("here", "here", echoHarnesses);
const machines: MachineEntry[] = [
  entryOf(here),
  { id: "desk", kind: "koi", name: "desk", where: "desk:7650", state: { error: "refused" } },
  { id: "old", kind: "koi", name: "old", where: "old:7650", state: { unpaired: true } },
  { id: "new", kind: "koi", name: "new", where: "new:7650", state: {} },
  { id: "ssh:box", kind: "ssh", name: "box", where: "box", state: { signIn: {} } },
];

mount(() => (
  <View class="flex-1 flex-row bg-background">
    <View class={`w-72 gap-5 ${list.inset}`}>
      <Each of={machines}>{(machine) => <MachineSection machine={machine()} />}</Each>
    </View>
    <View class="flex-1 gap-4 p-4">
      <Section title="Machines">
        <Each of={machines}>{(machine) => <MachineRow machine={machine()} />}</Each>
      </Section>
    </View>
  </View>
));
