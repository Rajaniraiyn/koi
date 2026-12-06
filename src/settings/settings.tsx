// Settings, in pages as T3 Code's: General (what new sessions start with, the
// composer's Return and follow-ups, notifications), Appearance (a live sample
// of a turn; the scheme, drawn small in each scheme's own colors, the palette
// and the accent; text and code sizes, the code font; density and width; what
// the conversation and the sidebar show), one page per provider (installed,
// signed in, its default model and mode, per machine), Devices (pairing, the
// machines paired with), Keyboard (the shortcuts; keyboards only) and About.
// The desktops show it in a window of its own (a dialog where there are no
// windows: `shell.tsx`), its pages listed at the left on the window's material
// as macOS's System Settings lists them, the page's name in the window's title
// and its title bar; phones push a list of the pages, and each page over it as
// a route of its own.
import { appInfo, colorScheme, effect, keymap, platform, resource, Scroll, signal, Text, untracked, View, type ViewRef } from "nsh";
import { ColorPicker, ColorSwatch, NavPage, Radio, RadioGroup, Switch, TextView } from "nsh/base";
import { Icon } from "nsh-icon";
import { Check, ChevronDown, ChevronRight, Info, Keyboard, Laptop, Link, Monitor, MonitorSmartphone, Moon, Palette, RotateCcw, RotateCw, Server, Settings2, Sun, SunMoon, X } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import base from "../../theme.json";
import { pairUrl } from "../sync/server";
import { QrCode } from "../app/qr-code";
import { type CatalogModel, defaultModelOf, modelCatalog } from "../composer/model-picker";
import { PermissionPicker } from "../composer/permission-picker";
import { commands, keys } from "../app/command-palette";
import { turnKeys } from "../conversation/turn-rail";
import { type Agent, agentIds, agents, type DefaultsChange, type Health, type Host, permissionModesOf } from "../host";
import { hosts, local, machines, type Machine, pairing, reconnect, servingMachine, webStatus } from "../sync/machines";
import { currentWindow, isAvailable as hasWindows } from "nsh/desktop";
import { pairingDialog, sidebar } from "../app/nav";
import { forgetMachine } from "../sidebar/sidebar";
import {
  accentOf,
  accents,
  codeFonts,
  codeSizes,
  densityChoices,
  paneChoices,
  display,
  followUp,
  look,
  notifyOn,
  type Palette as ThemePalette,
  paletteOf,
  palettes,
  proseLeading,
  proseSizes,
  resetLook,
  type Scheme,
  sendKey,
  setDisplay,
  setFollowUp,
  setLook,
  setNotifyOn,
  setSendKey,
  settingsOpen,
  type SettingsSection,
  settingsSection,
  typeChoices,
} from "./preferences";
import { agentIcons } from "../ui/brand-icons";
import { Button } from "../ui/button";
import { Header } from "../ui/header";
import { IconButton, Tip } from "../ui/icon-button";
import { Menu, MenuTrigger } from "../ui/menu";
import { SidebarRow } from "../ui/row";
import { focusRing } from "../ui/focus-ring";
import { Spinner } from "../ui/spinner";
import { TitleBar } from "../ui/title-bar";
import { controlHeight, iconSize } from "../ui/scale";
import { material, phone, touch } from "../lib/platform";

const close = () => settingsOpen.set(false);

type Page = { id: SettingsSection; label: string; icon: string; about: string };

/** Settings' pages, in groups: the shell can map them to routes. */
export const settingsPages: Page[][] = [
  [
    { id: "general", label: "General", icon: Settings2, about: "What new sessions start with, and how Koi behaves on this device." },
    { id: "appearance", label: "Appearance", icon: Palette, about: "How Koi looks on this device." },
    ...(touch ? [] : [{ id: "keyboard" as const, label: "Keyboard", icon: Keyboard, about: "Koi's shortcuts, as this keyboard writes them." }]),
  ],
  agentIds.map((agent) => ({ id: agent, label: agents[agent].label, icon: agentIcons[agent], about: `Whether ${agents[agent].label} is ready on each machine, and what its new sessions start with.` })),
  [
    { id: "devices", label: "Devices", icon: MonitorSmartphone, about: "Drive this machine's agents from a phone or another computer." },
    { id: "about", label: "About", icon: Info, about: "" },
  ],
];
const groupTitles = ["", "Providers", ""];
const pageOf = (id: SettingsSection) => settingsPages.flat().find((page) => page.id === id) ?? settingsPages[0][0];
/** The open page's name: Settings' window's title, as System Settings titles its window. */
export const settingsTitle = () => pageOf(settingsSection()).label;
/** Below this width Settings' pane lists its pages as icons (a dialog's; its window is never narrower). */
export const compactWidth = 640;

/**
 * Settings: the desktop's pane, or on a phone the list of pages, a page opening in its place (`section`: shown from
 * the start, for a route that pushes it).
 */
export function Settings(props: { section?: SettingsSection }) {
  return phone ? <PhoneSettings section={props.section} /> : <DesktopSettings />;
}

function DesktopSettings() {
  /** The pane's width: a narrow one lists the pages as icons. */
  const width = signal(1000);
  const compact = () => width() < compactWidth;
  // Escape in a text field leaves it for the page list (the page's row), and a second Escape closes Settings, as a
  // macOS or GNOME sheet does: of two bindings of a key the newest that may fire runs, so outside a field it is
  // `close`. An open menu or popover keeps its own Escape.
  const pageRows = new Map<SettingsSection, ViewRef>();
  keymap.bind(
    "escape",
    () => {
      const row = pageRows.get(settingsSection());
      if (row) row.focus();
      else close();
    },
    { when: "always" },
  );
  keymap.bind("escape", close, { when: "notEditing" });
  /** In its window: the page list on the window's material, the page's name in the title bar over the page. */
  const window = hasWindows ? currentWindow() : undefined;
  const CloseButton = () => <IconButton icon={X} label="Close settings" shortcut="escape" onPress={close} />;
  return (
    <View class={`flex-1 ${window ? `flex-row ${material ? "bg-transparent" : "bg-sidebar"}` : "bg-background"}`} onLayout={({ bounds }) => width.set(bounds.size.width)}>
      {/* A dialog has no title bar: its own header and close. */}
      <If when={!window}>
        <Header title="Settings" right={<CloseButton />} />
      </If>
      <View class="flex-1 flex-row">
        <View class={`shrink-0 ${window ? "" : "border-r border-line"} ${compact() ? "w-14" : "w-56"}`}>
          <If when={window}>
            <TitleBar>{null}</TitleBar>
          </If>
          <Scroll class="flex-1 bg-transparent" contentClass="gap-4 p-2">
            <Each of={settingsPages}>
              {(group, index) => (
                <View class="gap-0.5">
                  <If when={groupTitles[index()] && !compact()}>
                    <Text class="px-2.5 pb-1 text-xs font-medium text-faint">{groupTitles[index()]}</Text>
                  </If>
                  <Each of={group()}>
                    {(page) => (
                      <View tooltip={compact() ? <Tip label={page().label} /> : undefined}>
                        <SidebarRow ref={(ref) => pageRows.set(page().id, ref)} selected={settingsSection() === page().id} onPress={() => settingsSection.set(page().id)} accessibilityLabel={page().label}>
                          <Icon icon={page().icon} size={iconSize.base} class="text-muted-foreground group-selected:text-foreground" />
                          <If when={!compact()}>
                            <Text class="line-clamp-1 flex-1 text-sm text-foreground">{page().label}</Text>
                          </If>
                        </SidebarRow>
                      </View>
                    )}
                  </Each>
                </View>
              )}
            </Each>
          </Scroll>
        </View>
        <View class={`flex-1 bg-background ${window ? "border-l border-line" : ""}`}>
          <If when={window}>
            <TitleBar class="border-b border-line">
              <Text role="header" class="line-clamp-1 flex-1 pl-2 text-sm font-semibold text-foreground">{settingsTitle()}</Text>
            </TitleBar>
          </If>
          <Scroll class="flex-1" contentClass="items-center px-8 pb-12">
            <View class={`w-full max-w-155 gap-8 ${window ? "pt-6" : "pt-8"}`}>
              <View class="gap-1">
                {/* The title bar names the page in a window; a dialog names it here. */}
                <If when={!window}>
                  <Text role="header" class="text-xl font-semibold tracking-tight text-foreground">{settingsTitle()}</Text>
                </If>
                <If when={pageOf(settingsSection()).about}>{(about) => <Text class="text-sm text-muted-foreground">{about()}</Text>}</If>
              </View>
              {body(settingsSection())}
            </View>
          </Scroll>
        </View>
      </View>
    </View>
  );
}

/** A phone's Settings: its pages as an inset grouped list, each opened pushed over it (`section`), back returns to the list. */
function PhoneSettings(props: { section?: SettingsSection }) {
  const title = props.section ? pageOf(props.section).label : "Settings";
  return (
    <NavPage title={title} headerLargeTitle={!props.section} header={<Header title={title} onBack={() => (props.section ? sidebar.pop() : close())} />} class="bg-background">
      <If when={props.section} else={<PageList onOpen={(section) => sidebar.push({ name: "settings", section })} />}>
        {(id) => (
          <Scroll class="flex-1" contentClass="gap-8 px-4 pt-4 pb-12">
            <If when={pageOf(id()).about}>{(about) => <Text class="px-1 text-sm text-muted-foreground">{about()}</Text>}</If>
            {body(id())}
          </Scroll>
        )}
      </If>
    </NavPage>
  );
}

function PageList(props: { onOpen: (id: SettingsSection) => void }) {
  return (
    <Scroll class="flex-1" contentClass="gap-6 px-4 pt-4 pb-12">
      <Each of={settingsPages}>
        {(group, index) => (
          <View class="gap-2">
            <If when={groupTitles[index()]}>
              <Text role="header" class="px-4 text-xs font-medium text-muted-foreground">{groupTitles[index()]}</Text>
            </If>
            <View class="overflow-hidden rounded-(--radius) border border-border bg-card px-1 py-1">
              <Each of={group()}>
                {(page) => (
                  <SidebarRow onPress={() => props.onOpen(page().id)} accessibilityLabel={page().label}>
                    <View class="size-7 items-center justify-center rounded-md bg-muted">
                      <Icon icon={page().icon} size={iconSize.base} class="text-foreground" />
                    </View>
                    <Text class="flex-1 text-base text-foreground">{page().label}</Text>
                    <Icon icon={ChevronRight} size={iconSize.base} class="text-faint" />
                  </SidebarRow>
                )}
              </Each>
            </View>
          </View>
        )}
      </Each>
    </Scroll>
  );
}

/** A page's sections, built again only when the page changes. */
const body = (id: SettingsSection) => untracked(() => sections(id));

function sections(id: SettingsSection) {
  switch (id) {
    case "general":
      return <General />;
    case "appearance":
      return <Appearance />;
    case "devices":
      return <Devices />;
    case "keyboard":
      return <Shortcuts />;
    case "about":
      return <About />;
    default:
      return <Provider agent={id} />;
  }
}

/** A group of settings: its title (and what it is about), then its rows in one rounded card. */
function Section(props: { title: string; detail?: string; action?: JSX.Element; children: JSX.Element }) {
  return (
    <View class="gap-2.5">
      <View class="min-h-7 flex-row items-center gap-2 px-1">
        <View class="min-w-0 flex-1 gap-0.5">
          <Text role="header" class="text-sm font-semibold text-foreground">{props.title}</Text>
          <If when={props.detail}>{(detail) => <Text class="text-xs text-muted-foreground">{detail()}</Text>}</If>
        </View>
        {props.action}
      </View>
      <View class="rounded-(--radius) border border-border bg-card">{props.children}</View>
    </View>
  );
}

/** A row of a section: a label over an optional detail, its control at the end; `stacked` puts the control below. */
function Row(props: { label: string; detail?: string; icon?: string; first?: boolean; stacked?: boolean; dense?: boolean; children?: JSX.Element }) {
  return (
    <View class={`${props.stacked ? "gap-3" : "flex-row items-center gap-4"} px-4 ${props.dense ? `py-1.5 ${controlHeight}` : `py-3 ${touch ? "min-h-14" : "min-h-12"}`} ${props.first ? "" : "border-t border-line"}`}>
      <View class={`${props.stacked ? "" : "flex-1"} min-w-0 flex-row items-center gap-3`}>
        <If when={props.icon}>{(icon) => <Icon icon={icon()} size={iconSize.base} class="text-muted-foreground" />}</If>
        <View class="min-w-0 flex-1 gap-0.5">
          <Text class="text-sm text-foreground">{props.label}</Text>
          <If when={props.detail}>{(detail) => <Text class="text-xs text-muted-foreground">{detail()}</Text>}</If>
        </View>
      </View>
      {props.children}
    </View>
  );
}

/** A setting that takes effect at once. */
const Toggle = (props: { label: string; checked: boolean; onChange: (checked: boolean) => void }) => (
  <Switch
    checked={props.checked}
    onChange={({ checked }) => props.onChange(checked)}
    accessibilityLabel={props.label}
    class={`rounded-full ${focusRing}`}
    trackClass="w-11 rounded-full bg-input p-0.5 transition-colors checked:bg-primary"
    thumbClass="size-5 rounded-full bg-background shadow-sm transition-transform checked:translate-x-5 checked:bg-primary-foreground"
  />
);

/** A choice of a few, side by side: one silhouette, the chosen segment raised. */
function Segmented<Id extends string>(props: { label: string; options: { id: Id; label: string; icon?: string }[]; value: Id; onChange: (id: Id) => void }) {
  return (
    <RadioGroup axis="horizontal" accessibilityLabel={props.label} class="flex-row rounded-(--radius-control) border border-input bg-muted p-0.5">
      <Each of={props.options}>
        {(option) => (
          <Radio
            checked={props.value === option().id}
            onChange={() => props.onChange(option().id)}
            class={`group ${touch ? "min-h-(--control-touch)" : "min-h-(--control-sm)"} flex-row items-center justify-center gap-1.5 rounded-(--radius-control) px-3 hover:bg-hover checked:bg-background checked:shadow-sm ${focusRing}`}
          >
            <If when={option().icon}>{(icon) => <Icon icon={icon()} size={iconSize.small} class="text-muted-foreground group-checked:text-foreground" />}</If>
            <Text class="text-sm text-muted-foreground group-checked:text-foreground">{option().label}</Text>
          </Radio>
        )}
      </Each>
    </RadioGroup>
  );
}

/** Each connected machine's part of a section, titled with its name when there are several. */
function PerMachine(props: { empty: string; each: (props: { host: Host }) => JSX.Element }) {
  const Part = props.each;
  return (
    <>
      <Each of={hosts()}>
        {(host, index) => (
          <>
            <If when={hosts().length > 1}>
              <View class={`flex-row items-center gap-2 px-4 pt-3 pb-1 ${index() ? "border-t border-line" : ""}`}>
                <Icon icon={host() === local ? Laptop : Server} size={iconSize.small} class="text-faint" />
                <Text class="text-xs font-medium text-faint">{host().name}</Text>
              </View>
            </If>
            <Part host={host()} />
          </>
        )}
      </Each>
      <If when={!hosts().length}>
        <Row first label="No machine connected" detail={props.empty} />
      </If>
    </>
  );
}

// General

function General() {
  return (
    <>
      <Section title="New sessions" detail="Where a workspace has no sessions yet. After that, each workspace starts with what its last session used.">
        <PerMachine empty="Agents run on a desktop; connect to one under Devices." each={MachineDefaults} />
      </Section>
      <Section title="Composer">
        {/* Touch keyboards' Return adds a line: Send is the button. */}
        <If when={!touch}>
          <Row first label="Send with" detail={sendKey() === "enter" ? `${keymap.label("shift+enter")} adds a line` : `${keymap.label("enter")} adds a line`}>
            <Segmented
              label="Send with"
              options={[
                { id: "enter", label: keymap.label("enter") },
                { id: "mod+enter", label: keymap.label("mod+enter") },
              ]}
              value={sendKey()}
              onChange={setSendKey}
            />
          </Row>
        </If>
        <Row
          first={touch}
          label="Follow-ups"
          detail={`${followUp() === "steer" ? "A prompt sent while the agent works joins its turn" : "A prompt sent while the agent works waits for its turn to end"}.${touch ? "" : ` ${keymap.label("alt+enter")} does the other.`}`}
        >
          <Segmented
            label="Follow-ups"
            options={[
              { id: "steer", label: "Steer" },
              { id: "queue", label: "Queue" },
            ]}
            value={followUp()}
            onChange={setFollowUp}
          />
        </Row>
      </Section>
      <Section title="Notifications" detail="Only for sessions you are not looking at.">
        <Row first label="Finished" detail="A session finished, or stopped with an error.">
          <Toggle label="Notify when a session finishes" checked={notifyOn().finished} onChange={(finished) => setNotifyOn({ finished })} />
        </Row>
        <Row label="Needs approval" detail="A session waits for you to allow a tool.">
          <Toggle label="Notify when a session needs approval" checked={notifyOn().approval} onChange={(approval) => setNotifyOn({ approval })} />
        </Row>
      </Section>
    </>
  );
}

/** A machine's defaults, and a change to them that shows at once. */
function machineDefaults(host: Host) {
  const defaults = resource(() => host, (each) => each.defaults());
  const change = async (next: DefaultsChange) => {
    await host.setDefaults(next);
    defaults.refetch();
  };
  return { defaults, change };
}

/** The machine's default agent, and each agent's model and mode. */
function MachineDefaults(props: { host: Host }) {
  const { defaults, change } = machineDefaults(props.host);
  const catalog = modelCatalog(() => props.host);
  const agentChoice = () => (defaults()?.lastUsed ? "last" : defaults()?.agent);
  return (
    <>
      <Row first={hosts().length < 2} label="Agent">
        <Menu
          refocus={false}
          items={[
            { id: "last", label: "Last used", icon: RotateCw, checked: agentChoice() === "last" },
            ...agentIds.map((agent) => ({ id: agent, label: agents[agent].label, icon: agentIcons[agent], checked: agentChoice() === agent })),
          ]}
          onSelect={(id) => void change({ agent: agentIds.find((agent) => agent === id) ?? null })}
          accessibilityLabel="Default agent"
          trigger={
            <MenuTrigger
              icon={agentChoice() === "last" ? RotateCw : agentIcons[defaults()?.agent ?? agentIds[0]]}
              iconClass="text-foreground"
              label={agentChoice() === "last" ? `Last used (${agents[defaults()?.agent ?? agentIds[0]].label})` : agents[defaults()?.agent ?? agentIds[0]].label}
              accessibilityLabel="Default agent"
              chevron
            />
          }
        />
      </Row>
      <Each of={agentIds}>
        {(agent) => (
          <Row label={agents[agent()].label} icon={agentIcons[agent()]}>
            {/* Each named: the model and the mode can both be the agent's "Default". */}
            <View class="flex-row items-center gap-1">
              <Text class="text-xs text-faint">Model</Text>
              <ModelChoice agent={agent()} models={catalog()?.[agent()]} value={defaults()?.agents[agent()].model} onChange={(model) => void change({ agents: { [agent()]: { model } } })} />
              <Text class="ml-2 text-xs text-faint">Mode</Text>
              <PermissionPicker
                labeled
                refocus={false}
                modes={permissionModesOf(agent())}
                value={defaults()?.agents[agent()].permissionMode ?? ""}
                onChange={(permissionMode) => void change({ agents: { [agent()]: { permissionMode } } })}
              />
            </View>
          </Row>
        )}
      </Each>
    </>
  );
}

/** A default model: the agent's own (none), or one of its current models. */
function ModelChoice(props: { agent: Agent; models: CatalogModel[] | undefined; value: string | undefined; onChange: (model: string | null) => void }) {
  const own = () => props.models?.find((model) => model.id === defaultModelOf(props.models))?.label;
  const chosen = () => props.models?.find((model) => model.id === props.value)?.label;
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
          accessibilityLabel={`${agents[props.agent].label} default model`}
          // The model itself, the agent's default or not: its menu says which.
          trigger={<MenuTrigger label={chosen() ?? own() ?? "…"} accessibilityLabel={`${agents[props.agent].label} default model`} chevron />}
        />
      )}
    </If>
  );
}

// Appearance

const schemes: { id: Scheme; label: string; icon: string }[] = [
  { id: "system", label: "System", icon: SunMoon },
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
];

/** A palette's token in `mode`, over theme.json's, its `var(--…)` references followed. */
function tokenOf(palette: ThemePalette, mode: "light" | "dark", name: string) {
  const vars: Record<string, string> = { ...base.cssVars[mode], ...palette[mode] };
  let value = vars[name];
  while (value?.startsWith("var(--")) value = vars[value.slice(6, -1)];
  return value;
}

/** Koi drawn small in `mode`'s own colors and the chosen palette's: the sidebar, a prompt, the agent's lines, the composer with its send button. */
function Miniature(props: { mode: "light" | "dark"; side?: "left" | "right" }) {
  const color = (name: string) => tokenOf(paletteOf(look().palette), props.mode, name);
  const fill = (name: string) => ({ backgroundColor: color(name) });
  return (
    <View class={`absolute inset-y-0 ${props.side === "right" ? "right-0" : "left-0"} w-28 flex-row`} style={fill("background")}>
      <View class="w-8 gap-1 border-r p-1.5" style={{ ...fill("sidebar"), borderColor: color("sidebar-border") }}>
        <View class="h-1 w-4 rounded-full" style={fill("faint")} />
        <View class="mt-1 h-1.5 rounded-xs" style={fill("raised")} />
        <View class="h-1.5 rounded-xs" style={fill("border")} />
        <View class="h-1.5 rounded-xs" style={fill("border")} />
      </View>
      <View class="flex-1 justify-between p-1.5">
        <View class="h-2.5 w-9 self-end rounded-sm" style={fill("raised")} />
        <View class="gap-1">
          <View class="h-1 w-14 rounded-full" style={fill("faint")} />
          <View class="h-1 w-10 rounded-full" style={fill("border")} />
        </View>
        <View class="h-4.5 flex-row items-center justify-end rounded-sm border px-0.5" style={{ ...fill("card"), borderColor: color("border") }}>
          <View class="size-3 rounded-full" style={{ backgroundColor: accentOf(look().accent).color[props.mode] }} />
        </View>
      </View>
    </View>
  );
}

function SchemePreview(props: { scheme: Scheme }) {
  return (
    <View class="relative h-18 w-28 flex-row overflow-hidden rounded-md">
      <If when={props.scheme === "system"} else={<Miniature mode={props.scheme === "dark" ? "dark" : "light"} />}>
        <View class="relative w-14 overflow-hidden">
          <Miniature mode="light" />
        </View>
        <View class="relative w-14 overflow-hidden">
          <Miniature mode="dark" side="right" />
        </View>
      </If>
    </View>
  );
}

/** A palette in the scheme shown: its page and sidebar, its text in its three strengths. */
function PaletteSwatch(props: { palette: ThemePalette }) {
  const color = (name: string) => tokenOf(props.palette, colorScheme(), name);
  return (
    <View class="h-9 w-14 flex-row overflow-hidden rounded-md border" style={{ backgroundColor: color("background"), borderColor: color("border") }}>
      <View class="w-3.5 border-r" style={{ backgroundColor: color("sidebar"), borderColor: color("sidebar-border") }} />
      <View class="flex-1 justify-center gap-1 px-1.5">
        <View class="h-1 w-6 rounded-full" style={{ backgroundColor: color("foreground") }} />
        <View class="h-1 w-5 rounded-full" style={{ backgroundColor: color("muted-foreground") }} />
        <View class="h-1 w-3 rounded-full" style={{ backgroundColor: color("faint") }} />
      </View>
    </View>
  );
}

/**
 * Replies as the conversation shows them, at the chosen sizes (`text-prose`, `text-code`), line height
 * (`proseLeading`) and code font: what session.tsx's Markdown names, so the sample is the real thing.
 */
const sampleProse = () => ({
  root: `gap-2.5 text-(length:--text-prose) ${proseLeading()} text-foreground`,
  code: "rounded-sm bg-muted px-1 py-px font-mono text-(length:--text-code)",
  codeBlock: "overflow-hidden rounded-(--radius) border border-line bg-card",
  codeBlockCode: "font-mono text-(length:--text-code) leading-normal",
});
const sampleReply = [
  "The test reads `config.json` from the folder it runs in. Resolve it from the test's own file:",
  "```ts\nconst config = new URL(\"./config.json\", import.meta.url);\nexpect(await read(config)).toMatchObject({ retries: 3 });\n```",
].join("\n\n");

/** A turn in small: a prompt in its bubble, a tool call, the reply with code, in the theme and sizes chosen. */
function Sample() {
  return (
    <View accessibilityLabel="Preview" class="gap-3 bg-background p-4">
      <View class="items-end">
        <View class="max-w-[85%] rounded-(--radius-pane) bg-secondary px-4 py-2.5">
          <Text class={`text-(length:--text-prose) ${proseLeading()} text-secondary-foreground`}>Why does the config test fail in CI?</Text>
        </View>
      </View>
      <View class="flex-row items-center gap-1.5">
        <Icon icon={display().expandTools ? ChevronDown : ChevronRight} size={iconSize.small} class="text-muted-foreground" />
        <Text class="text-sm text-muted-foreground">Ran bun test config</Text>
      </View>
      <TextView markdown={sampleReply} classes={sampleProse()} codeBlockScrollbar={false} />
    </View>
  );
}

/** A choice of sizes in points, from a menu: the system's own where it has menus (iOS, Android). */
function SizeChoice(props: { label: string; sizes: number[]; value: number; onChange: (size: number) => void }) {
  return (
    <Menu
      refocus={false}
      items={props.sizes.map((size) => ({ id: String(size), label: `${size} pt`, checked: size === props.value }))}
      onSelect={(id) => props.onChange(Number(id))}
      accessibilityLabel={props.label}
      trigger={<MenuTrigger label={`${props.value} pt`} accessibilityLabel={props.label} chevron />}
    />
  );
}

/** Where each system sets its text size, which every text in Koi follows; macOS has none for apps. */
const systemTextSize: Record<string, string> = {
  ios: "Settings › Display & Brightness › Text Size",
  android: "Settings › Display › Font size",
  windows: "Settings › Accessibility › Text size",
  linux: "Your desktop's text scaling",
  web: "Your browser's text size",
};

function Appearance() {
  const chosen = () => look();
  const codeFont = () => codeFonts.find((font) => font.family === chosen().codeFont) ?? codeFonts[0];
  return (
    <>
      <Section title="Preview" action={<Button variant="ghost" icon={RotateCcw} label="Reset" accessibilityLabel="Reset appearance" onPress={resetLook} />}>
        <View class="overflow-hidden rounded-(--radius)">
          <Sample />
        </View>
      </Section>
      <Section title="Theme" detail={chosen().scheme === "system" ? "Follows your system's appearance." : undefined}>
        <View class="p-4">
          <RadioGroup axis="horizontal" accessibilityLabel="Theme" class="flex-row flex-wrap gap-4">
            <Each of={schemes}>
              {(each) => (
                <Radio
                  checked={chosen().scheme === each().id}
                  onChange={() => setLook({ scheme: each().id })}
                  accessibilityLabel={each().label}
                  class={`group items-center gap-2 rounded-(--radius) ${focusRing}`}
                >
                  <View class="rounded-(--radius) border-2 border-transparent p-0.5 group-checked:border-primary">
                    <View class="overflow-hidden rounded-md border border-border">
                      <SchemePreview scheme={each().id} />
                    </View>
                  </View>
                  <View class="flex-row items-center gap-1.5">
                    <Icon icon={each().icon} size={iconSize.small} class="text-muted-foreground group-checked:text-foreground" />
                    <Text class="text-sm text-muted-foreground group-checked:font-medium group-checked:text-foreground">{each().label}</Text>
                  </View>
                </Radio>
              )}
            </Each>
          </RadioGroup>
        </View>
        <Row stacked label="Palette" detail={paletteOf(chosen().palette).detail}>
          <RadioGroup axis="horizontal" accessibilityLabel="Palette" class="flex-row flex-wrap gap-3">
            <Each of={palettes}>
              {(each) => (
                <Radio
                  checked={chosen().palette === each().id}
                  onChange={() => setLook({ palette: each().id })}
                  accessibilityLabel={each().label}
                  class={`group items-center gap-1.5 rounded-(--radius) ${focusRing}`}
                >
                  <View class="rounded-(--radius) border-2 border-transparent p-0.5 group-checked:border-primary">
                    <PaletteSwatch palette={each()} />
                  </View>
                  <Text class="text-xs text-muted-foreground group-checked:font-medium group-checked:text-foreground">{each().label}</Text>
                </Radio>
              )}
            </Each>
          </RadioGroup>
        </Row>
        <Row label="Accent" detail={`${accentOf(chosen().accent).label}: buttons, selection and focus rings.`}>
          <ColorPicker value={accentOf(chosen().accent).color[colorScheme()]} class="flex-row flex-wrap justify-end gap-2">
            <Each of={accents}>
              {(each) => (
                <ColorSwatch
                  color={each().color[colorScheme()]}
                  accessibilityLabel={each().label}
                  onPress={() => setLook({ accent: each().id })}
                  class={`group ${touch ? "size-8" : "size-6"} items-center justify-center rounded-full border border-border ${focusRing}`}
                >
                  <View class="opacity-0 group-selected:opacity-100">
                    {/* Only the chosen accent shows its check, and it is the theme's primary now. */}
                    <Icon icon={Check} size={iconSize.small} class="text-primary-foreground" />
                  </View>
                </ColorSwatch>
              )}
            </Each>
          </ColorPicker>
        </Row>
      </Section>
      <If when={typeChoices}>
        <Section title="Text" detail={systemTextSize[platform.os] ? `Sizes grow with your system's text size (${systemTextSize[platform.os]}).` : undefined}>
          <Row first label="Replies" detail="The conversation's text.">
            <SizeChoice label="Reply text size" sizes={proseSizes} value={chosen().proseSize} onChange={(proseSize) => setLook({ proseSize })} />
          </Row>
          <Row label="Line height">
            <Segmented
              label="Line height"
              options={[
                { id: "comfortable", label: "Relaxed" },
                { id: "compact", label: "Compact" },
              ]}
              value={chosen().leading}
              onChange={(leading) => setLook({ leading })}
            />
          </Row>
          <Row label="Code" detail="Code blocks, diffs and files.">
            <SizeChoice label="Code text size" sizes={codeSizes} value={chosen().codeSize} onChange={(codeSize) => setLook({ codeSize })} />
          </Row>
          <If when={codeFont()}>
            {(font) => (
              <Row label="Code font">
                <Menu
                  refocus={false}
                  items={codeFonts.map((each) => ({ id: each.family, label: each.label, checked: each.family === chosen().codeFont }))}
                  onSelect={(codeFont) => setLook({ codeFont })}
                  accessibilityLabel="Code font"
                  trigger={<MenuTrigger label={font().label} accessibilityLabel="Code font" chevron />}
                />
              </Row>
            )}
          </If>
        </Section>
      </If>
      <If when={typeChoices}>
        <Section title="Layout">
          <If when={densityChoices}>
            <Row first label="Density" detail="The height of rows, buttons and fields.">
              <Segmented
                label="Density"
                options={[
                  { id: "comfortable", label: "Comfortable" },
                  { id: "compact", label: "Compact" },
                ]}
                value={chosen().density}
                onChange={(density) => setLook({ density })}
              />
            </Row>
          </If>
          <If when={paneChoices}>
            <Row first={!densityChoices} label="Main pane" detail="Inset as an island on the window, or flush beside the sidebar, edge to edge.">
              <Segmented
                label="Main pane"
                options={[
                  { id: "inset", label: "Inset" },
                  { id: "flush", label: "Flush" },
                ]}
                value={chosen().pane}
                onChange={(pane) => setLook({ pane })}
              />
            </Row>
          </If>
          <Row first={!paneChoices} label="Corners" detail="How round buttons, cards and the pane are.">
            <Segmented
              label="Corners"
              options={[
                { id: "rounded", label: "Rounded" },
                { id: "subtle", label: "Subtle" },
                { id: "square", label: "Square" },
              ]}
              value={chosen().corners}
              onChange={(corners) => setLook({ corners })}
            />
          </Row>
          <If when={paneChoices}>
            <Row label="Conversation width" detail="How wide replies and the composer grow in a large window.">
              <Segmented
                label="Conversation width"
                options={[
                  { id: "default", label: "Default" },
                  { id: "wide", label: "Wide" },
                ]}
                value={chosen().width}
                onChange={(width) => setLook({ width })}
              />
            </Row>
          </If>
        </Section>
      </If>
      <Section title="Conversation">
        <Row first label="Show tool calls opened" detail="A turn's commands, edits and searches, with their output.">
          <Toggle label="Show tool calls opened" checked={display().expandTools} onChange={(expandTools) => setDisplay({ expandTools })} />
        </Row>
        <Row label="Show reasoning" detail="The agent's thinking, among its work.">
          <Toggle label="Show reasoning" checked={display().showReasoning} onChange={(showReasoning) => setDisplay({ showReasoning })} />
        </Row>
        <Row label="Wrap long lines" detail="In diffs and files, rather than scrolling sideways.">
          <Toggle label="Wrap long lines" checked={display().wrapLines} onChange={(wrapLines) => setDisplay({ wrapLines })} />
        </Row>
        {/* Phones show one column. */}
        <If when={!phone}>
          <Row label="Diffs" detail="Split where the panel is wide enough.">
            <Segmented
              label="Diff layout"
              options={[
                { id: "unified", label: "Unified" },
                { id: "split", label: "Split" },
              ]}
              value={display().diffLayout}
              onChange={(diffLayout) => setDisplay({ diffLayout })}
            />
          </Row>
        </If>
      </Section>
      <Section title="Sidebar">
        <Row first label="Times" detail={display().times === "relative" ? "How long ago each session changed." : display().times === "absolute" ? "When each session changed: today's time, else its day." : "Sessions show no time."}>
          <Segmented
            label="Session times"
            options={[
              { id: "relative", label: "Ago" },
              { id: "absolute", label: "Time" },
              { id: "off", label: "Off" },
            ]}
            value={display().times}
            onChange={(times) => setDisplay({ times })}
          />
        </Row>
      </Section>
    </>
  );
}

// Providers

function Provider(props: { agent: Agent }) {
  const refreshes = signal(0);
  return (
    <>
      <Section
        title="Status"
        action={<Button variant="ghost" icon={RotateCw} label="Check again" accessibilityLabel={`Check ${agents[props.agent].label} again`} onPress={() => refreshes.update((n) => n + 1)} />}
      >
        <PerMachine empty="Agents run on a desktop; connect to one under Devices." each={(part) => <AgentHealth host={part.host} agent={props.agent} refreshes={refreshes} />} />
      </Section>
      <Section title="New sessions" detail="Where a workspace has no sessions with this agent yet.">
        <PerMachine empty="Connect to a machine under Devices." each={(part) => <AgentDefaults host={part.host} agent={props.agent} />} />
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
    // At launch what the last launch's check said, then this launch's, once it answers.
    if (!refresh) void asked.then(() => props.host.health(false, true)).then(health.set, () => {});
  };
  // At first what the host knows; asked again with each Check again.
  effect(() => {
    const refresh = props.refreshes() > 0;
    untracked(() => load(refresh));
  });
  const state = () => health()?.[props.agent];
  return (
    <>
      <Row first={hosts().length < 2} label="Installed" detail={state() ? (state()?.installed ? state()?.version || "Version unknown" : state()?.message || "Not found on this machine") : loading() ? "Checking…" : "Unknown"}>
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

/** A status: a spinner while checking, then a dot, green for yes and `off`'s tone for no. */
const Mark = (props: { loading: boolean; on: boolean | undefined; off: string }) => (
  <If when={!props.loading} else={<Spinner size={iconSize.small} class="text-faint" />}>
    <View accessibilityLabel={props.on ? "Yes" : "No"} class={`size-2 rounded-full ${props.on === undefined ? "bg-faint" : props.on ? "bg-up" : props.off}`} />
  </If>
);

function AgentDefaults(props: { host: Host; agent: Agent }) {
  const { defaults, change } = machineDefaults(props.host);
  const catalog = modelCatalog(() => props.host);
  return (
    <>
      <Row first={hosts().length < 2} label="Model">
        <ModelChoice agent={props.agent} models={catalog()?.[props.agent]} value={defaults()?.agents[props.agent].model} onChange={(model) => void change({ agents: { [props.agent]: { model } } })} />
      </Row>
      <Row label="Permission mode" detail={permissionModesOf(props.agent).find((mode) => mode.id === defaults()?.agents[props.agent].permissionMode)?.description}>
        <PermissionPicker
          labeled
          refocus={false}
          modes={permissionModesOf(props.agent)}
          value={defaults()?.agents[props.agent].permissionMode ?? ""}
          onChange={(permissionMode) => void change({ agents: { [props.agent]: { permissionMode } } })}
        />
      </Row>
    </>
  );
}

// Devices

function Devices() {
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
        <Each of={machines()}>{(machine, index) => <MachineRow machine={machine()} first={index() === 0} />}</Each>
        <If when={!machines().length}>
          <Row first icon={Monitor} label="No machines yet" detail={phone ? "Connect to a desktop running Koi to drive its agents." : "Connect to another desktop running Koi."} />
        </If>
      </Section>
    </>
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
    <View class={`flex-row items-center gap-3 px-4 py-2.5 ${props.first ? "" : "border-t border-line"} ${touch ? "min-h-14" : "min-h-12"}`}>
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

/** The shortcuts the composer and the conversation bind (src/components/composer.tsx, src/pages/session.tsx, the model picker). */
const composerKeys: { label: string; keys: string[] }[] = [
  { label: "Send", keys: ["enter"] },
  { label: "New line", keys: ["shift+enter"] },
  { label: "Send, whichever key Send with names", keys: ["mod+enter"] },
  { label: "Stop the running turn", keys: ["escape"] },
  { label: "Focus the composer", keys: ["mod+l"] },
  { label: "Previous and next prompt", keys: ["up", "down"] },
  { label: "Choose a model", keys: ["mod+shift+m"] },
  { label: "Previous and next message", keys: [turnKeys.previous, turnKeys.next] },
];
const paletteKeys: { label: string; keys: string[] }[] = [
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

function ShortcutList(props: { title: string; list: { label: string; keys: string[] }[] }) {
  return (
    <Section title={props.title}>
      <Each of={props.list}>
        {(each, index) => (
          <Row dense first={index() === 0} label={each().label}>
            <Keys keys={each().keys} />
          </Row>
        )}
      </Each>
    </Section>
  );
}

function Shortcuts() {
  const swapped = () => (sendKey() === "enter" ? composerKeys : composerKeys.map((each) => (each.label === "Send" ? { ...each, keys: ["mod+enter"] } : each.label === "New line" ? { ...each, keys: ["enter"] } : each)));
  return (
    <>
      <ShortcutList title="App" list={[...commands.flatMap((command) => (command.shortcut ? [{ label: command.title, keys: [command.shortcut] }] : [])), ...paletteKeys]} />
      <ShortcutList title="Composer" list={swapped().filter((each) => sendKey() === "enter" || !each.label.startsWith("Send,"))} />
    </>
  );
}

// About

function About() {
  const info = appInfo();
  const version = [info.version ?? "dev", info.build ? `(${info.build})` : "", info.development ? "· development" : ""].filter(Boolean).join(" ");
  return (
    <Section title="Koi">
      <Row first label="Version" detail={version} />
      <Row label="Platform" detail={platform.name} />
      <If when={local}>{(host) => <Row label="This machine" detail={host().name} />}</If>
    </Section>
  );
}
