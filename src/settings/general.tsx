import { defaultEfforts, efforts, optionSchema, type HarnessOption, type NativeOption, type OptionValue } from "../harness/settings";
import { Input, SearchField } from "../ui/input";
import { parseJson } from "../lib/json";
import { messageOf } from "../lib/errors";
import { computed, keymap, signal, Text, View } from "nsh";
import { Slider } from "nsh/base";
import { type Agent, agentIds, agents, type DefaultsChange, type Host, permissionModesOf } from "../host";
import { harnessIcon } from "../ui/harness-icon";
import { queries } from "../host/queries";
import { hardwareKeyboard } from "../lib/input";
import { hosts, local } from "../app/machines";
import { askToNotify } from "../app/notify";
import { keepInTray, launchAtLogin, offersTray } from "../app/presence";
import { cells, systemWindows } from "../lib/traits";
import { feedbackChoices, offersSounds, playClip } from "../ui/feedback";
import { Button } from "../ui/button";
import { tiny } from "../ui/scale";
import { SegmentedRow, Loaded, MenuRow, PerMachine, Row, Section, SwitchRow } from "./parts";
import { followUp, interfaceFeedback, notifyOn, sendKey, setFollowUp, setInterfaceFeedback, setNotifyOn, setSendKey, setSounds, setWebLinks, sounds, webLinks } from "../theme/preferences";
import { invertingPress } from "../app/links";
import { catalogOf, defaultModelOf } from "../composer/models";
import { pendingMode } from "../composer/pending-mode";
import * as icon from "../ui/icon";

const needsDesktop = "Agents run on a desktop; connect to one under Devices.";

export function General() {
  return (
    <>
      <Section title="New sessions" detail="Where a workspace has no sessions yet. After that, each workspace starts with what its last session used.">
        <PerMachine empty={needsDesktop} each={MachineDefaults} />
      </Section>
      <Section title="Composer">
        {/* A soft keyboard's Return adds a line: Send is the button. */}
        <If when={hardwareKeyboard()}>
          <SegmentedRow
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
        <SegmentedRow
          label="Follow-ups"
          detail={`${followUp() === "steer" ? "A prompt sent while the agent works joins its turn" : "A prompt sent while the agent works waits for its turn to end"}.${hardwareKeyboard() ? ` ${keymap.label("alt+enter")} does the other.` : ""}`}
          options={[
            { id: "steer", label: "Steer" },
            { id: "queue", label: "Queue" },
          ]}
          value={followUp()}
          onChange={setFollowUp}
        />
        <SegmentedRow
          label="Approvals and questions"
          detail={`${pendingMode() === "pinned" ? "Stay pinned over the composer, which stays under them" : "Take the composer's place until answered; what you typed waits in it"}. From the agent or its subagents.`}
          options={[
            { id: "pinned", label: "Pinned" },
            { id: "replace", label: "Replace composer" },
          ]}
          value={pendingMode()}
          onChange={pendingMode.set}
        />
      </Section>
      {/* Where Koi has a browser panel: a terminal's cells send every link to the system. */}
      <If when={!cells}>
        <Section title="Links">
          <SegmentedRow
            label="Open web links in"
            detail={`${webLinks() === "koi" ? "A web page opens in a panel beside the conversation" : "A web page opens in your browser"}. Mail links open in your mail app.${hardwareKeyboard() ? ` ${invertingPress()} opens one in the other.` : ""}`}
            options={[
              { id: "koi", label: "Koi" },
              { id: "system", label: "Browser" },
            ]}
            value={webLinks()}
            onChange={setWebLinks}
          />
        </Section>
      </If>
      <Section title="Notifications" detail="Only for sessions you are not looking at.">
        <SwitchRow label="Notify when a session finishes" detail="A session finished, or stopped with an error." checked={notifyOn().finished} onChange={(finished) => (setNotifyOn({ finished }), finished && void askToNotify())} />
        <SwitchRow label="Notify when a session needs approval" detail="A session waits for you to allow a tool." checked={notifyOn().approval} onChange={(approval) => (setNotifyOn({ approval }), approval && void askToNotify())} />
        {/* Settings: opt-in. Switched on, it plays the clip once, so the user hears how loud it is. */}
        <If when={offersSounds()}>
          <SwitchRow label="Play sounds" detail="A quiet sound for the events above while Koi is in the background." checked={sounds()} onChange={(on) => (setSounds(on), on && playClip("finished"))} />
        </If>
      </Section>
      {/* Where the OS leaves a press's feedback to the app and has haptics (Android's own settings decide there): a
          choice of them or nothing, felt as it is made. */}
      <If when={feedbackChoices().length > 1}>
        <Section title="Feedback">
          <SegmentedRow
            label="Interface feedback"
            detail={feedbackChoices().find((choice) => choice.id === interfaceFeedback())?.detail}
            options={feedbackChoices()}
            value={interfaceFeedback()}
            onChange={setInterfaceFeedback}
          />
        </Section>
      </If>
      {/* The machine whose sessions these are runs the rule, so only this machine's is set here. */}
      <If when={local?.autoArchive}>{(rule) => <AutoArchive rule={rule()} />}</If>
      {/* Platform class: a desktop whose windows are the app's own. */}
      <If when={systemWindows}>
        <ThisComputer />
      </If>
    </>
  );
}

const archiveAfter = [
  { id: "0", label: "Never" },
  { id: "7", label: "After a week" },
  { id: "30", label: "After a month" },
  { id: "90", label: "After three months" },
] as const;

/** "Archive idle sessions": off by default; an archived session keeps everything and comes back from the sidebar's Archived. */
function AutoArchive(props: { rule: { days(): number; setDays(days: number): void } }) {
  return (
    <Section title="Archive" detail="Archived sessions leave the sidebar and keep everything, compressed. Bring one back from Archived.">
      <MenuRow
        label="Archive idle sessions"
        detail="Sessions on this computer with no activity for this long."
        options={archiveAfter}
        value={archiveAfter.find((option) => Number(option.id) === props.rule.days())?.id ?? "0"}
        onChange={(id) => props.rule.setDays(Number(id))}
      />
    </Section>
  );
}

/** Opening at login, and where closing the window quits the app (Windows, Linux) staying in the tray instead. */
function ThisComputer() {
  const login = launchAtLogin();
  return (
    <Section title="This computer">
      <SwitchRow label="Open at login" detail="Koi starts when you log in, so a paired phone finds this computer." checked={login.on()} onChange={login.set} />
      <If when={offersTray}>
        <SwitchRow label="Keep running in the tray" detail="Closing the window leaves Koi in the tray: agents keep working, and a paired phone keeps its host." checked={keepInTray()} onChange={keepInTray.set} />
      </If>
    </Section>
  );
}

function machineDefaults(host: Host) {
  const defaults = queries.defaults(host);
  const change = async (next: DefaultsChange) => {
    await host.setDefaults(next);
    // A workspace that remembers nothing starts with these.
    queries.defaults.invalidate(host);
    queries.workspaceDefaults.invalidate(host);
  };
  return { defaults, change };
}

function MachineDefaults(props: { host: Host }) {
  const { defaults, change } = machineDefaults(props.host);
  const current = () => agents[defaults()?.agent ?? agentIds[0]];
  const choice = () => (defaults()?.lastUsed ? "last" : (defaults()?.agent ?? agentIds[0]));
  return (
    <>
      <MenuRow
        label="Agent"
        searchLabel={agentIds.length > 8 ? "Search harnesses" : undefined}
        options={[
          { id: "last", label: `Last used (${current().label})`, icon: icon.refresh },
          ...agentIds.map((agent) => ({ id: agent, label: agents[agent].label, icon: harnessIcon(agent) })),
        ]}
        value={choice()}
        onChange={(id) => void change({ agent: agentIds.find((agent) => agent === id) ?? null })}
      />
      <MenuRow
        label="Reasoning effort"
        detail="Applies to harnesses that support it."
        options={efforts.filter((entry) => defaultEfforts.some(({ id }) => id === entry.id) || defaults()?.effort === entry.id)}
        value={defaults()?.effort ?? "provider-default"}
        onChange={(effort) => void change({ effort })}
      />
    </>
  );
}

export function HarnessSettings(props: { agent: Agent }) {
  const selected = signal<string>();
  const current = () => hosts().find((host) => host.id === selected()) ?? hosts()[0];
  const selectedHosts = () => {
    const host = current();
    return host ? [host] : [];
  };
  return (
    <>
      <If when={hosts().length > 1}>
        <Section>
          <MenuRow label="Machine" options={hosts().map((host) => ({ id: host.id, label: host.name }))} value={current()?.id ?? ""} onChange={selected.set} />
        </Section>
      </If>
      <Each of={selectedHosts()}>
        {(host) => <HarnessOnMachine agent={props.agent} host={host()} />}
      </Each>
      <If when={!current()}>
        <Section><Row label="No machine connected" detail={needsDesktop} /></Section>
      </If>
    </>
  );
}

function HarnessOnMachine(props: { agent: Agent; host: Host }) {
  const harness = agents[props.agent].harness;
  const refresh = () => {
    queries.harnessHealth.refetch(props.host, props.agent);
    queries.models.refetch(props.host, props.agent);
    if (harness.discoverOptions) queries.harnessOptions.refetch(props.host, props.agent);
  };
  return (
    <>
      <Section title="Status" action={<Button variant="ghost" icon={icon.refresh} label="Check again" accessibilityLabel={`Check ${agents[props.agent].label} again`} onPress={refresh} />}>
        <AgentHealth host={props.host} agent={props.agent} />
      </Section>
      <Section title="New sessions" detail="Defaults for workspaces that haven’t used this harness.">
        <AgentDefaults host={props.host} agent={props.agent} />
      </Section>
      <If when={harness.options?.length || harness.discoverOptions}>
        <Section title="Harness options" detail="Changes apply from the next turn.">
          <HarnessOptions host={props.host} agent={props.agent} />
        </Section>
      </If>
    </>
  );
}

function HarnessOptions(props: { host: Host; agent: Agent }) {
  const { defaults, change } = machineDefaults(props.host);
  const discover = agents[props.agent].harness.discoverOptions ? queries.harnessOptions(props.host, props.agent) : undefined;
  const filter = signal("");
  const matches = (field: HarnessOption) => field.label.toLowerCase().includes(filter().trim().toLowerCase());
  const fields = () => agents[props.agent].harness.options ?? [];
  const native = () => discover?.() ?? [];
  const error = signal("");
  const changeOption = async (id: string, value: OptionValue | null) => {
    error.set("");
    try {
      await change({ agents: { [props.agent]: { options: { [id]: value } } } });
      if (fields().some((field) => field.id === id && field.refreshCatalog)) {
        queries.models.refetch(props.host, props.agent);
        queries.harnessHealth.refetch(props.host, props.agent);
      }
    } catch (failure) {
      error.set(messageOf(failure));
    }
  };
  return (
    <Loaded value={defaults() && (!discover || !discover.loading())} label="Loading harness options">
      {() => (
        <>
          <If when={fields().length + native().length > 8}>
            <View class="px-(--space-inset) py-2"><SearchField value={filter()} onChange={filter.set} placeholder="Filter options" /></View>
          </If>
          <Each of={fields().filter(matches)} key={(field) => field.id}>
            {(field) => {
              const option = field();
              return <HarnessOptionRow field={option} value={defaults()?.agents[props.agent]?.options?.[option.id]} onChange={(value) => changeOption(option.id, value)} />;
            }}
          </Each>
          <Each of={native().filter(matches)} key={(option) => option.id}>
            {(field) => (
              <NativeDefault option={field()} value={defaults()?.agents[props.agent]?.options?.[field().id]} onChange={(value) => changeOption(field().id, value)} />
            )}
          </Each>
          <If when={filter().trim() && !fields().some(matches) && !native().some(matches)}>
            <Text class="px-(--space-inset) py-2 text-sm text-muted-foreground">No matching options</Text>
          </If>
          <If when={discover && !native().length && !fields().length}>
            <Text class="px-(--space-inset) py-2 text-sm text-muted-foreground">{discover?.error() ? "Could not load options from the harness." : "This harness reports no machine-wide options."}</Text>
          </If>
          <If when={error()}>{(error) => <Text class="px-3 py-2 text-sm text-destructive">{error()}</Text>}</If>
        </>
      )}
    </Loaded>
  );
}

function NativeDefault(props: { option: NativeOption; value?: OptionValue; onChange: (value: OptionValue | null) => Promise<void> }) {
  if (props.option.kind === "switch") {
    return (
      <SwitchRow
        label={props.option.label}
        detail={props.option.detail ?? (props.value === undefined ? "Harness default" : undefined)}
        checked={typeof props.value === "boolean" ? props.value : props.option.value === true}
        onChange={(value) => void props.onChange(value)}
        reset={props.value === undefined ? undefined : () => void props.onChange(null)}
      />
    );
  }
  const choices = () => props.option.kind === "choice" ? props.option.choices.map((choice) => ({ ...choice, label: choice.group ? `${choice.group} · ${choice.label}` : choice.label })) : [];
  return (
    <MenuRow
      label={props.option.label}
      detail={props.option.detail}
      options={[{ id: "", label: "Harness default" }, ...choices()]}
      value={String(props.value ?? "")}
      onChange={(value) => void props.onChange(value || null)}
    />
  );
}

function HarnessOptionRow(props: { field: HarnessOption; value?: OptionValue; onChange: (value: OptionValue | null) => Promise<void> }) {
  const field = props.field;
  if (field.kind === "switch") {
    return <SwitchRow label={field.label} detail={field.detail} checked={typeof props.value === "boolean" ? props.value : field.default ?? false} onChange={(value) => void props.onChange(value)} reset={props.value === undefined ? undefined : () => void props.onChange(null)} />;
  }
  if (field.kind === "choice") {
    return <MenuRow label={field.label} detail={field.detail} options={[{ id: "", label: "Harness default" }, ...field.choices]} value={String(props.value ?? "")} onChange={(value) => void props.onChange(value || null)} />;
  }
  const draft = signal<string>();
  // Each read several times per keystroke: serialized and checked once per change.
  const schema = optionSchema(field);
  const stored = computed(() => props.value === undefined ? "" : field.kind === "json" ? JSON.stringify(props.value, undefined, 2) : String(props.value));
  const text = computed(() => draft() ?? stored());
  const parsed = computed(() => schema.safeParse(field.kind === "number" ? Number(text()) : field.kind === "json" ? parseJson(text()) : text()));
  const save = async () => {
    const result = parsed();
    if (!text().trim()) await props.onChange(null);
    else if (result.success) await props.onChange(result.data);
  };
  const invalid = () => !!text().trim() && !parsed().success;
  return (
    <Row label={field.label} detail={invalid() ? field.kind === "number" ? `Enter a whole number from ${field.min} to ${field.max}.` : parsed().error?.issues[0]?.message : field.detail} stacked>
      {field.kind === "number" && (
        <Slider
          accessibilityLabel={`${field.label} range`}
          min={field.min}
          max={field.max}
          scale={field.min > 0 && field.max / field.min > 20 ? "logarithmic" : "linear"}
          value={text().trim() && !invalid() ? Number(text()) : field.min}
          onChange={({ value }) => typeof value === "number" && draft.set(String(value))}
          trackClass="mx-2 h-9 justify-center"
          indicatorClass="h-1.5 rounded-full bg-muted"
          rangeClass="rounded-full bg-primary"
          thumbClass="size-4 rounded-full border-(length:--hairline) border-border bg-background shadow-sm"
        />
      )}
      <View class="flex-row gap-2">
        <Input class={field.kind === "json" ? "min-h-20 flex-1" : "flex-1"} multiline={field.kind === "json"} keyboardType={field.kind === "number" ? "number-pad" : undefined} accessibilityLabel={field.label} placeholder={field.kind === "json" ? "{}" : "Harness default"} value={text()} onChange={({ value }) => draft.set(value)} autoCapitalize="none" autoCorrect={false} />
        <Button label="Save" accessibilityLabel={`Save ${field.label}`} disabled={invalid() || text() === stored()} onPress={() => void save()} />
      </View>
    </Row>
  );
}

function AgentHealth(props: { host: Host; agent: Agent }) {
  const state = queries.harnessHealth(() => [props.host, props.agent]);
  const loading = () => state.loading();
  return (
    <>
      <Row label="Installed" detail={state() ? (state()?.installed ? state()?.version || "Ready" : state()?.message || "Not found on this machine") : loading() ? "Checking…" : "Unknown"}>
        <Mark loading={loading()} on={state()?.installed} off="bg-destructive" />
      </Row>
      <If when={state()?.installed && state()?.signedIn !== undefined}>
        <Row label="Signed in" detail={state()?.signedIn ? undefined : state()?.message}>
          <Mark loading={loading()} on={state()?.signedIn} off="bg-warn" />
        </Row>
      </If>
    </>
  );
}

const Mark = (props: { loading: boolean; on?: boolean; off: string }) => (
  <Loaded value={!props.loading} label="Checking">
    {() => (
      <View class={`${tiny} items-center justify-center`}>
        <View accessibilityLabel={props.on ? "Yes" : "No"} class={`size-2 rounded-full ${props.on === undefined ? "bg-faint" : props.on ? "bg-up" : props.off}`} />
      </View>
    )}
  </Loaded>
);

function AgentDefaults(props: { host: Host; agent: Agent }) {
  const { defaults, change } = machineDefaults(props.host);
  const models = queries.models(() => [props.host, props.agent]);
  const catalog = () => catalogOf(models() ?? []);
  const saved = () => defaults()?.agents[props.agent];
  const modelOptions = () => {
    const listed = catalog();
    const defaultLabel = listed.find((model) => model.id === defaultModelOf(listed))?.label;
    const selected = saved()?.model;
    return [
      { id: "", label: defaultLabel ? `Harness default · ${defaultLabel}` : "Harness default" },
      ...(selected && !listed.some((model) => model.id === selected) ? [{ id: selected, label: selected }] : []),
      ...listed,
    ];
  };
  const modes = permissionModesOf(props.agent);
  const mode = () => modes.find(({ id }) => id === saved()?.permissionMode) ?? modes.find((mode) => mode.isDefault) ?? modes[0];
  return (
    <>
      <MenuRow
        label="Model"
        accessibilityLabel={`${agents[props.agent].label} default model`}
        options={modelOptions()}
        value={saved()?.model ?? ""}
        searchLabel="Search models"
        onChange={(model) => void change({ agents: { [props.agent]: { model: model || null } } })}
      />
      <If when={modes.length}>
        <MenuRow
          label="Permission mode"
          detail={mode()?.description}
          options={modes.map(({ id, label, icon, dangerous }) => ({ id, label: dangerous ? `${label} · Risky` : label, icon }))}
          value={mode()?.id ?? ""}
          onChange={(permissionMode) => void change({ agents: { [props.agent]: { permissionMode } } })}
        />
      </If>
    </>
  );
}
