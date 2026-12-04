// Settings, one short column: Appearance (the scheme and the accent), Devices
// (this machine's pairing code, the machines paired with), Agents (whether
// Claude Code and Codex are installed and signed in, per machine) and About.
// The desktops show it in the main pane under the window's bar; phones push it
// as a page.
import { appInfo, colorScheme, effect, platform, Scroll, signal, Text, untracked, View } from "nsh";
import { ColorPicker, ColorSwatch, NavPage, Radio, RadioGroup } from "nsh/base";
import { Icon } from "nsh-icon";
import { Check, Laptop, Link, RotateCw, Server, X } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import { pairUrl } from "../sync/server";
import { QrCode } from "../components/qr-code";
import { agentIds, agents, type Agent, type Health, type Host } from "../host";
import { forget, hosts, local, machines, type Machine, pairing, reconnect, servingMachine, webStatus } from "../machines";
import { pairingDialog, phone } from "../nav";
import { accent, accentOf, accents, type Scheme, scheme, setAccent, setScheme, settingsOpen } from "../settings";
import { Button } from "../ui/button";
import { Header } from "../ui/header";
import { IconButton } from "../ui/icon-button";
import { Spinner } from "../ui/spinner";
import { TitleBar } from "../ui/title-bar";

const close = () => settingsOpen.set(false);

export function Settings() {
  const body = (
    <Scroll class="flex-1" contentClass={`items-center ${phone ? "px-4" : "px-8"} pb-12`}>
      <View class={`w-full max-w-155 gap-8 ${phone ? "pt-4" : "pt-8"}`}>
        <Appearance />
        <Devices />
        <Agents />
        <About />
      </View>
    </Scroll>
  );
  if (phone)
    return (
      <NavPage title="Settings" header={<Header title="Settings" onBack={close} />} onDismiss={close} class="bg-background">
        {body}
      </NavPage>
    );
  return (
    <View class="flex-1 bg-background">
      <TitleBar class="border-b border-line">
        <Text class="flex-1 pl-2 text-sm font-semibold text-foreground">Settings</Text>
        <IconButton icon={X} label="Close settings" onPress={close} />
      </TitleBar>
      {body}
    </View>
  );
}

/** A section: its title, then its rows in one rounded group. */
function Section(props: { title: string; action?: JSX.Element; children: JSX.Element }) {
  return (
    <View class="gap-2.5">
      <View class="min-h-7 flex-row items-center px-1">
        <Text class="flex-1 text-sm font-semibold text-foreground">{props.title}</Text>
        {props.action}
      </View>
      <View class="rounded-(--radius) border border-border bg-card">{props.children}</View>
    </View>
  );
}

/** A row of a section: a label over an optional detail, its control at the end; `stacked` puts the control below. */
function Row(props: { label: string; detail?: string; first?: boolean; stacked?: boolean; children?: JSX.Element }) {
  return (
    <View class={`${props.stacked ? "gap-3" : "flex-row items-center gap-4"} px-4 py-3 ${props.first ? "" : "border-t border-line"} ${phone ? "min-h-14" : "min-h-12"}`}>
      <View class={`${props.stacked ? "" : "flex-1"} min-w-0 gap-0.5`}>
        <Text class="text-sm text-foreground">{props.label}</Text>
        <If when={props.detail}>{(detail) => <Text class="text-xs text-muted-foreground">{detail()}</Text>}</If>
      </View>
      {props.children}
    </View>
  );
}

// Appearance

const schemes: { id: Scheme; label: string }[] = [
  { id: "system", label: "System" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
];

function Appearance() {
  return (
    <Section title="Appearance">
      <Row first label="Theme" detail={scheme() === "system" ? "Follows your system's appearance" : undefined}>
        {/* A segmented control: one silhouette, the chosen segment filled. */}
        <RadioGroup axis="horizontal" accessibilityLabel="Theme" class="flex-row rounded-(--radius-control) bg-muted p-0.5">
          <Each of={schemes}>
            {(each) => (
              <Radio
                checked={scheme() === each().id}
                onChange={() => setScheme(each().id)}
                class="group min-h-7 items-center justify-center rounded-md px-3 hover:bg-hover checked:bg-background checked:shadow-sm"
              >
                <Text class="text-sm text-muted-foreground group-checked:text-foreground">{each().label}</Text>
              </Radio>
            )}
          </Each>
        </RadioGroup>
      </Row>
      <Row label="Accent" detail={accentOf(accent()).label}>
        <ColorPicker value={accentOf(accent()).color[colorScheme()]} class="flex-row flex-wrap justify-end gap-2">
          <Each of={accents}>
            {(each) => (
              <ColorSwatch
                color={each().color[colorScheme()]}
                accessibilityLabel={each().label}
                onPress={() => setAccent(each().id)}
                class="group size-6 items-center justify-center rounded-full border border-border"
              >
                <View class="opacity-0 group-selected:opacity-100">
                  {/* Only the chosen accent shows its check, and it is the theme's primary now. */}
                  <Icon icon={Check} size={13} class="text-primary-foreground" />
                </View>
              </ColorSwatch>
            )}
          </Each>
        </ColorPicker>
      </Row>
    </Section>
  );
}

// Devices

function Devices() {
  return (
    <Section
      title="Devices"
      action={servingMachine ? undefined : <Button variant="ghost" icon={Link} label="Connect to a machine…" onPress={() => pairingDialog.set("connect")} />}
    >
      <If when={pairing()}>
        {(at) => (
          <Row first label="Pair a device" detail="Scan with a phone's camera, or enter this address and code on the other device. The code works once, for five minutes.">
            <View class="items-center gap-1.5">
              <QrCode value={pairUrl(at())} size={phone ? 104 : 96} accessibilityLabel="Pairing QR code" />
              <Text class="font-mono text-xs text-foreground">{at().code}</Text>
            </View>
          </Row>
        )}
      </If>
      <If when={pairing()}>
        {(at) => (
          <Row label="This machine" detail={local?.name ?? servingMachine ?? ""}>
            <Text class="font-mono text-xs text-muted-foreground">{at().address}</Text>
          </Row>
        )}
      </If>
      <Each of={machines()}>{(machine) => <MachineRow machine={machine()} first={!pairing()} />}</Each>
      <If when={!pairing() && !machines().length}>
        <Row first label="No machines yet" detail={phone ? "Connect to a desktop running Koi to drive its agents." : "Pair a phone, or connect to another desktop running Koi."} />
      </If>
    </Section>
  );
}

function MachineRow(props: { machine: Machine; first: boolean }) {
  const served = props.machine.address === servingMachine;
  const state = (): { label: string; tone: string } => {
    const { host, error } = props.machine;
    if (served) return { label: webStatus(), tone: host ? "bg-up" : "bg-faint" };
    if (host) return host.connected?.() === false ? { label: "Disconnected", tone: "bg-warn" } : { label: "Connected", tone: "bg-up" };
    if (error) return { label: "Offline", tone: "bg-destructive" };
    return { label: "Connecting…", tone: "bg-faint" };
  };
  return (
    <View class={`flex-row items-center gap-3 px-4 py-2.5 ${props.first ? "" : "border-t border-line"} ${phone ? "min-h-14" : "min-h-12"}`}>
      <Icon icon={Server} size={15} class="text-muted-foreground" />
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
        <Button variant="ghost" label="Forget" accessibilityLabel={`Forget ${props.machine.address}`} onPress={() => forget(props.machine.address)} />
      </If>
    </View>
  );
}

// Agents

function Agents() {
  const refreshes = signal(0);
  return (
    <Section
      title="Agents"
      action={<Button variant="ghost" icon={RotateCw} label="Refresh" accessibilityLabel="Refresh agents" onPress={() => refreshes.update((n) => n + 1)} />}
    >
      <Each of={hosts()}>
        {(host, index) => <HostAgents host={host()} first={index() === 0} titled={hosts().length > 1} refreshes={refreshes} />}
      </Each>
      <If when={!hosts().length}>
        <Row first label="No machine connected" detail="Agents run on a desktop; connect to one under Devices." />
      </If>
    </Section>
  );
}

function HostAgents(props: { host: Host; first: boolean; titled: boolean; refreshes: () => number }) {
  const health = signal<Record<Agent, Health>>();
  const loading = signal(false);
  const load = (refresh: boolean) => {
    loading.set(true);
    props.host.health(refresh).then(health.set, () => {}).finally(() => loading.set(false));
  };
  // At first what the host knows; asked again with each Refresh.
  effect(() => {
    const refresh = props.refreshes() > 0;
    untracked(() => load(refresh));
  });
  return (
    <>
      <If when={props.titled}>
        <View class={`flex-row items-center gap-2 px-4 pt-3 pb-1 ${props.first ? "" : "border-t border-line"}`}>
          <Icon icon={props.host === local ? Laptop : Server} size={13} class="text-faint" />
          <Text class="text-xs font-medium text-faint">{props.host.name}</Text>
        </View>
      </If>
      <Each of={agentIds}>
        {(agent, index) => {
          const state = () => health()?.[agent()];
          const detail = () => {
            const now = state();
            if (!now) return loading() ? "Checking…" : "Unknown";
            if (!now.installed) return now.message || "Not installed";
            return [now.version, now.signedIn === false ? "Not signed in" : now.signedIn ? "Signed in" : undefined].filter(Boolean).join(" · ") || now.message;
          };
          const tone = () => {
            const now = state();
            return !now ? "bg-faint" : !now.installed ? "bg-destructive" : now.signedIn === false ? "bg-warn" : "bg-up";
          };
          return (
            <Row first={props.first && !props.titled && index() === 0} label={agents[agent()].label} detail={detail()}>
              <If when={loading()} else={<View accessibilityLabel={state()?.installed ? "Ready" : "Unavailable"} class={`size-2 rounded-full ${tone()}`} />}>
                <Spinner size={14} class="text-faint" />
              </If>
            </Row>
          );
        }}
      </Each>
    </>
  );
}

// About

function About() {
  const info = appInfo();
  const version = [info.version ?? "dev", info.build ? `(${info.build})` : "", info.development ? "· development" : ""].filter(Boolean).join(" ");
  return (
    <Section title="About">
      <Row first label={info.name ?? "Koi"} detail={`Version ${version}`}>
        <Text class="text-xs text-faint">{platform.name}</Text>
      </Row>
    </Section>
  );
}
