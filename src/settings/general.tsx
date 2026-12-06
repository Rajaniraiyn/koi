import { effect, keymap, resource, signal, Text, untracked, View } from "nsh";
import { RotateCw } from "nsh-icon-lucide";
import { PermissionPicker } from "../composer/permission-picker";
import { type Agent, agentIds, agents, type DefaultsChange, type Health, type Host, permissionModesOf } from "../host";
import { touch } from "../lib/platform";
import { hosts } from "../sync/machines";
import { agentIcons } from "../ui/brand-icons";
import { Button } from "../ui/button";
import { Menu, MenuTrigger } from "../ui/menu";
import { iconSize } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { ChoiceRow, MenuRow, PerMachine, Row, Section, SwitchRow } from "./parts";
import { followUp, notifyOn, sendKey, setFollowUp, setNotifyOn, setSendKey } from "./preferences";
import { defaultModelOf, modelCatalog, type CatalogModel } from "../composer/models";

const needsDesktop = "Agents run on a desktop; connect to one under Devices.";

export function General() {
  return (
    <>
      <Section title="New sessions" detail="Where a workspace has no sessions yet. After that, each workspace starts with what its last session used.">
        <PerMachine empty={needsDesktop} each={MachineDefaults} />
      </Section>
      <Section title="Composer">
        {/* Touch keyboards' Return adds a line: Send is the button. */}
        <If when={!touch}>
          <ChoiceRow
            label="Send with"
            detail={`${keymap.label(sendKey() === "enter" ? "shift+enter" : "enter")} adds a line`}
            options={[
              { id: "enter", label: keymap.label("enter") },
              { id: "mod+enter", label: keymap.label("mod+enter") },
            ]}
            value={sendKey()}
            onChange={setSendKey}
          />
        </If>
        <ChoiceRow
          label="Follow-ups"
          detail={`${followUp() === "steer" ? "A prompt sent while the agent works joins its turn" : "A prompt sent while the agent works waits for its turn to end"}.${touch ? "" : ` ${keymap.label("alt+enter")} does the other.`}`}
          options={[
            { id: "steer", label: "Steer" },
            { id: "queue", label: "Queue" },
          ]}
          value={followUp()}
          onChange={setFollowUp}
        />
      </Section>
      <Section title="Notifications" detail="Only for sessions you are not looking at.">
        <SwitchRow label="Notify when a session finishes" detail="A session finished, or stopped with an error." checked={notifyOn().finished} onChange={(finished) => setNotifyOn({ finished })} />
        <SwitchRow label="Notify when a session needs approval" detail="A session waits for you to allow a tool." checked={notifyOn().approval} onChange={(approval) => setNotifyOn({ approval })} />
      </Section>
    </>
  );
}

function machineDefaults(host: Host) {
  const defaults = resource(() => host, (each) => each.defaults());
  const change = async (next: DefaultsChange) => {
    await host.setDefaults(next);
    defaults.refetch();
  };
  return { defaults, change };
}

function MachineDefaults(props: { host: Host }) {
  const { defaults, change } = machineDefaults(props.host);
  const catalog = modelCatalog(() => props.host);
  const current = () => agents[defaults()?.agent ?? agentIds[0]];
  const choice = () => (defaults()?.lastUsed ? "last" : (defaults()?.agent ?? agentIds[0]));
  return (
    <>
      <MenuRow
        label="Agent"
        options={[
          { id: "last", label: `Last used (${current().label})`, icon: RotateCw },
          ...agentIds.map((agent) => ({ id: agent, label: agents[agent].label, icon: agentIcons[agent] })),
        ]}
        value={choice()}
        onChange={(id) => void change({ agent: agentIds.find((agent) => agent === id) ?? null })}
      />
      <Each of={agentIds}>
        {(agent) => (
          <Row label={agents[agent()].label} icon={agentIcons[agent()]}>
            <View class="flex-row items-center gap-1">
              <Text class="text-xs text-faint">Model</Text>
              <ModelChoice agent={agent()} models={catalog()?.[agent()]} value={defaults()?.agents[agent()].model} onChange={(model) => void change({ agents: { [agent()]: { model } } })} />
              <Text class="ml-2 text-xs text-faint">Mode</Text>
              <ModePicker agent={agent()} value={defaults()?.agents[agent()].permissionMode} onChange={(permissionMode) => void change({ agents: { [agent()]: { permissionMode } } })} />
            </View>
          </Row>
        )}
      </Each>
    </>
  );
}

const ModePicker = (props: { agent: Agent; value?: string; onChange: (mode: string) => void }) => (
  <PermissionPicker labeled refocus={false} modes={permissionModesOf(props.agent)} value={props.value ?? ""} onChange={props.onChange} />
);

function ModelChoice(props: { agent: Agent; models?: CatalogModel[]; value?: string; onChange: (model: string | null) => void }) {
  const own = () => props.models?.find((model) => model.id === defaultModelOf(props.models))?.label;
  const chosen = () => props.models?.find((model) => model.id === props.value)?.label;
  const label = `${agents[props.agent].label} default model`;
  return (
    <If when={props.models} else={<Spinner size={iconSize.small} class="text-faint" />}>
      {(models) => (
        <Menu
          refocus={false}
          items={[
            { id: "", label: "Agent's default", detail: own(), checked: !props.value },
            ...models()
              .filter((model) => !model.legacy || model.id === props.value)
              .map((model, index) => ({ id: model.id, label: model.label, checked: model.id === props.value, separated: index === 0 })),
          ]}
          onSelect={(id) => props.onChange(id || null)}
          accessibilityLabel={label}
          trigger={<MenuTrigger label={chosen() ?? own() ?? "…"} accessibilityLabel={label} chevron />}
        />
      )}
    </If>
  );
}

export function Provider(props: { agent: Agent }) {
  const refreshes = signal(0);
  return (
    <>
      <Section
        title="Status"
        action={hosts().length ? <Button variant="ghost" icon={RotateCw} label="Check again" accessibilityLabel={`Check ${agents[props.agent].label} again`} onPress={() => refreshes.update((n) => n + 1)} /> : undefined}
      >
        <PerMachine empty={needsDesktop} each={(part) => <AgentHealth host={part.host} agent={props.agent} refreshes={refreshes} />} />
      </Section>
      <Section title="New sessions" detail="Where a workspace has no sessions with this agent yet.">
        <PerMachine empty="Add a machine under Devices." each={(part) => <AgentDefaults host={part.host} agent={props.agent} />} />
      </Section>
    </>
  );
}

function AgentHealth(props: { host: Host; agent: Agent; refreshes: () => number }) {
  const health = signal<Record<Agent, Health>>();
  const loading = signal(false);
  const load = (refresh: boolean) => {
    loading.set(true);
    const asked = props.host.health(refresh).then(health.set, () => {}).finally(() => loading.set(false));
    // At launch show the last launch's check, then this launch's once it answers.
    if (!refresh) void asked.then(() => props.host.health(false, true)).then(health.set, () => {});
  };
  effect(() => {
    const refresh = props.refreshes() > 0;
    untracked(() => load(refresh));
  });
  const state = () => health()?.[props.agent];
  return (
    <>
      <Row label="Installed" detail={state() ? (state()?.installed ? state()?.version || "Version unknown" : state()?.message || "Not found on this machine") : loading() ? "Checking…" : "Unknown"}>
        <Mark loading={loading()} on={state()?.installed} off="bg-destructive" />
      </Row>
      <If when={state()?.installed}>
        <Row label="Signed in" detail={state()?.signedIn === false ? `Sign in with ${agents[props.agent].label} in a terminal on this machine.` : state()?.signedIn ? undefined : state()?.message}>
          <Mark loading={loading()} on={state()?.signedIn} off="bg-warn" />
        </Row>
      </If>
    </>
  );
}

const Mark = (props: { loading: boolean; on?: boolean; off: string }) => (
  <If when={!props.loading} else={<Spinner size={iconSize.small} class="text-faint" />}>
    <View accessibilityLabel={props.on ? "Yes" : "No"} class={`size-2 rounded-full ${props.on === undefined ? "bg-faint" : props.on ? "bg-up" : props.off}`} />
  </If>
);

function AgentDefaults(props: { host: Host; agent: Agent }) {
  const { defaults, change } = machineDefaults(props.host);
  const catalog = modelCatalog(() => props.host);
  return (
    <>
      <Row label="Model">
        <ModelChoice agent={props.agent} models={catalog()?.[props.agent]} value={defaults()?.agents[props.agent].model} onChange={(model) => void change({ agents: { [props.agent]: { model } } })} />
      </Row>
      <Row label="Permission mode" detail={permissionModesOf(props.agent).find((mode) => mode.id === defaults()?.agents[props.agent].permissionMode)?.description}>
        <ModePicker agent={props.agent} value={defaults()?.agents[props.agent].permissionMode} onChange={(permissionMode) => void change({ agents: { [props.agent]: { permissionMode } } })} />
      </Row>
    </>
  );
}
