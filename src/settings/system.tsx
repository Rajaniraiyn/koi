// Devices (pairing, the machines paired with), Keyboard (the shortcuts; keyboards only) and About.
import { appInfo, keymap, platform, Text, View } from "nsh";
import { Icon } from "nsh-icon";
import { Link, Monitor, RotateCw, Server } from "nsh-icon-lucide";
import { commands, keys } from "../app/command-palette";
import { pairingDialog } from "../app/nav";
import { QrCode } from "../app/qr-code";
import { turnKeys } from "../conversation/turn-rail";
import { phone, touch } from "../lib/platform";
import { forgetMachine } from "../sidebar/sidebar";
import { local, type Machine, machines, pairing, reconnect, servingMachine, webStatus } from "../sync/machines";
import { pairUrl } from "../sync/server";
import { Button } from "../ui/button";
import { IconButton } from "../ui/icon-button";
import { iconSize } from "../ui/scale";
import { Row, Section } from "./parts";
import { sendKey } from "./preferences";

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
                  <Text class="text-xs text-muted-foreground">{local?.name ?? servingMachine ?? "This machine"}</Text>
                  <Text class="font-mono text-sm text-foreground">{at().address}</Text>
                </View>
              </View>
            </View>
          </Section>
        )}
      </If>
      <Section
        title="Machines"
        detail={servingMachine ? undefined : "Other desktops running Koi, whose agents this device drives."}
        action={servingMachine ? undefined : <Button variant="ghost" icon={Link} label="Connect…" accessibilityLabel="Connect to a machine…" onPress={() => pairingDialog.set("connect")} />}
      >
        <Each of={machines()}>{(machine) => <MachineRow machine={machine()} />}</Each>
        <If when={!machines().length}>
          <Row icon={Monitor} label="No machines yet" detail={phone ? "Connect to a desktop running Koi to drive its agents." : "Connect to another desktop running Koi."} />
        </If>
      </Section>
    </>
  );
}

function MachineRow(props: { machine: Machine }) {
  const served = props.machine.address === servingMachine;
  const state = (): { label: string; tone: string } => {
    const { host, error } = props.machine;
    if (served) return { label: webStatus(), tone: host ? "bg-up" : "bg-faint" };
    if (host) return host.connected?.() === false ? { label: "Disconnected", tone: "bg-warn" } : { label: "Connected", tone: "bg-up" };
    if (error) return { label: "Offline", tone: "bg-destructive" };
    return { label: "Connecting…", tone: "bg-faint" };
  };
  return (
    <View class={`flex-row items-center gap-3 border-t border-line px-4 py-2.5 first:border-t-0 ${touch ? "min-h-14" : "min-h-12"}`}>
      <Icon icon={Server} size={iconSize.base} class="text-muted-foreground" />
      <View class="min-w-0 flex-1 gap-0.5">
        <Text class="line-clamp-1 text-sm text-foreground">{props.machine.host?.name ?? props.machine.address}</Text>
        <View class="flex-row items-center gap-1.5">
          <View class={`size-1.5 rounded-full ${state().tone}`} />
          <Text class="line-clamp-1 text-xs text-muted-foreground">{props.machine.host ? `${state().label} · ${props.machine.address}` : state().label}</Text>
        </View>
      </View>
      <If when={!props.machine.host && props.machine.error}>
        <IconButton icon={RotateCw} label={`Reconnect to ${props.machine.address}`} onPress={() => reconnect(props.machine.address).catch(() => {})} />
      </If>
      <If when={!served}>
        <Button variant="ghost" label="Forget" accessibilityLabel={`Forget ${props.machine.address}`} onPress={() => void forgetMachine(props.machine.address, props.machine.host?.name)} />
      </If>
    </View>
  );
}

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
  { label: "Choose a model", keys: ["mod+shift+m"] },
  { label: "Previous and next message", keys: [turnKeys.previous, turnKeys.next] },
];
const paletteKeys: Shortcut[] = [
  { label: "Command palette", keys: [keys.palette] },
  { label: "Commands", keys: [keys.commands] },
  { label: "Toggle side panel", keys: [keys.panel] },
  { label: "Toggle bottom panel", keys: [keys.terminal] },
  { label: "Show changes", keys: [keys.changes] },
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
      <ShortcutList title="App" list={[...commands.flatMap((command) => (command.shortcut ? [{ label: command.title, keys: [command.shortcut] }] : [])), ...paletteKeys]} />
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
