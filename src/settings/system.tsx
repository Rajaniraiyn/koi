// Devices (pairing, the machines this device drives), Keyboard (the shortcuts; keyboards only) and About.
import { appInfo, keymap, platform, Text, View } from "nsh";
import { Icon } from "nsh-icon";
import { Monitor, Plus } from "nsh-icon-lucide";
import { shortcuts } from "../app/commands";
import { pairingDialog } from "../app/nav";
import { QrCode } from "../app/qr-code";
import { turnKeys } from "../conversation/turn-rail";
import { phone, runsAgents, touch, web } from "../lib/platform";
import { act, actionFor, kinds, type Tone } from "../sidebar/machine";
import type { MachineEntry } from "../sync/machine";
import { local, machineList, pairing } from "../sync/machines";
import { pairUrl } from "../sync/server";
import { Button } from "../ui/button";
import { iconSize } from "../ui/scale";
import { Row, Section } from "./parts";
import { sendKey } from "./preferences";
import { askForget } from "../sidebar/actions";

// Devices

export function Devices() {
  return (
    <>
      <If when={pairing()}>
        {(at) => (
          <Section title="Pair a device" detail="Scan with a phone's camera, or enter this address and code on the other device. The code works once, for five minutes.">
            <View class={`${phone ? "" : "flex-row"} items-center gap-5 p-4`}>
              <View class="rounded-md bg-background p-2">
                <QrCode value={pairUrl(at())} size={phone ? 136 : 112} accessibilityLabel="Pairing QR code" />
              </View>
              <View selectable class="flex-1 gap-3">
                <View class="gap-0.5">
                  <Text class="text-xs text-muted-foreground">Code</Text>
                  <Text class="font-mono text-xl tracking-widest text-foreground">{at().code}</Text>
                </View>
                <View class="gap-0.5">
                  <Text class="text-xs text-muted-foreground">{machineList()[0]?.name ?? "This machine"}</Text>
                  <Text class="font-mono text-sm text-foreground">{at().address}</Text>
                </View>
              </View>
            </View>
          </Section>
        )}
      </If>
      <Section
        title="Machines"
        detail={web ? undefined : runsAgents ? "Other desktops running Koi, and machines reached over SSH, whose agents this device drives." : "Desktops running Koi, whose agents this device drives."}
        action={web ? undefined : <Button variant="ghost" icon={Plus} label="Add machine…" onPress={() => pairingDialog.set("connect")} />}
      >
        <Each of={machineList()} key={(machine) => machine.id}>
          {(machine) => <MachineRow machine={machine()} />}
        </Each>
        <If when={!machineList().length}>
          <Row icon={Monitor} label="No machines yet" detail={phone ? "Add a desktop running Koi to drive its agents." : "Add another desktop running Koi."} />
        </If>
      </Section>
    </>
  );
}

/** A machine of the list: its kind's mark, its name and where it is, its status line, and what helps (the sidebar's status table) or forgets it. */
export function MachineRow(props: { machine: MachineEntry }) {
  const status = () => actionFor(props.machine.state);
  return (
    <View class={`flex-row items-center gap-3 border-t border-line px-4 py-2.5 first:border-t-0 ${touch ? "min-h-14" : "min-h-12"}`}>
      <Icon icon={kinds[props.machine.kind].icon} size={iconSize.base} class="text-muted-foreground" />
      <View class="min-w-0 flex-1 gap-0.5">
        <Text class="line-clamp-1 text-sm text-foreground">{props.machine.name}</Text>
        <View class="flex-row items-center gap-1.5">
          <View class={`size-1.5 rounded-full ${tones[status().tone]}`} />
          <Text class="line-clamp-1 text-xs text-muted-foreground">{[status().status, props.machine.where].filter(Boolean).join(" · ")}</Text>
        </View>
      </View>
      <If when={status().action}>
        {(action) => <Button variant="ghost" icon={action().icon} label={action().label} accessibilityLabel={`${action().label} (${props.machine.name})`} onPress={() => act(props.machine)} />}
      </If>
      <If when={props.machine.kind !== "this" && !web}>
        <Button variant="ghost" label="Forget" accessibilityLabel={`Forget ${props.machine.name}`} onPress={() => void askForget(props.machine)} />
      </If>
    </View>
  );
}

/** Each status tone's dot. */
const tones: Record<Tone, string> = { up: "bg-up", warn: "bg-warn", destructive: "bg-destructive", faint: "bg-faint" };

// Keyboard

type Shortcut = { label: string; keys: string[] };

/** The shortcuts the composer and the conversation bind (composer.tsx, conversation.tsx, the model picker), as Send with sets Return. */
const composerKeys = (swap: boolean): Shortcut[] => [
  { label: "Send", keys: [swap ? "mod+enter" : "enter"] },
  { label: "New line", keys: [swap ? "enter" : "shift+enter"] },
  ...(swap ? [] : [{ label: "Send, whichever key Send with names", keys: ["mod+enter"] }]),
  { label: "Stop the running turn", keys: ["escape"] },
  { label: "Focus the composer", keys: ["mod+l"] },
  { label: "Previous and next prompt", keys: ["up", "down"] },
  { label: "Previous and next message", keys: [turnKeys.previous, turnKeys.next] },
];

const Keys = (props: { keys: string[] }) => (
  <View class="flex-row gap-1">
    <Each of={props.keys}>
      {(key) => (
        <View class="min-w-6 items-center rounded-md border border-border bg-muted px-1.5 py-0.5">
          <Text class="font-mono text-xs text-foreground">{keymap.label(key())}</Text>
        </View>
      )}
    </Each>
  </View>
);

function ShortcutList(props: { title: string; list: Shortcut[] }) {
  return (
    <Section title={props.title}>
      <Each of={props.list}>
        {(each) => (
          <Row dense label={each().label}>
            <Keys keys={each().keys} />
          </Row>
        )}
      </Each>
    </Section>
  );
}

export function Shortcuts() {
  return (
    <>
      <ShortcutList title="App" list={shortcuts()} />
      <ShortcutList title="Composer" list={composerKeys(sendKey() === "mod+enter")} />
    </>
  );
}

// About

export function About() {
  const info = appInfo();
  const version = [info.version ?? "dev", info.build ? `(${info.build})` : "", info.development ? "· development" : ""].filter(Boolean).join(" ");
  return (
    <Section title="Koi">
      <Row label="Version" detail={version} />
      <Row label="Platform" detail={platform.name} />
      <If when={local}>{(host) => <Row label="This machine" detail={host().name} />}</If>
    </Section>
  );
}
