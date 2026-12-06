// Settings, in pages as T3 Code's: General, Appearance, one page per provider, Devices, Keyboard (keyboards only)
// and About (their bodies: general.tsx, appearance.tsx, system.tsx, composed of parts.tsx's rows). This file is the
// container each platform gives them: the desktops show Settings in a window of its own (a dialog where there are no
// windows: `shell.tsx`), its pages listed at the left on the window's material as macOS's System Settings lists
// them, the page's name in the window's title and its title bar; phones push a list of the pages, and each page
// over it as a route of its own.
import { keymap, Scroll, signal, Text, untracked, View, type ViewRef } from "nsh";
import { NavPage } from "nsh/base";
import { currentWindow, isAvailable as hasWindows } from "nsh/desktop";
import { Icon } from "nsh-icon";
import { ChevronRight, Info, Keyboard, MonitorSmartphone, Palette, Settings2, X } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import { sidebar } from "../app/nav";
import { agentIds, agents } from "../host";
import { material, phone, touch } from "../lib/platform";
import { agentIcons } from "../ui/brand-icons";
import { Header } from "../ui/header";
import { IconButton, Tip } from "../ui/icon-button";
import { SidebarRow } from "../ui/row";
import { iconSize } from "../ui/scale";
import { TitleBar } from "../ui/title-bar";
import { Appearance } from "./appearance";
import { General, Provider } from "./general";
import { settingsOpen, type SettingsSection, settingsSection } from "./preferences";
import { About, Devices, Shortcuts } from "./system";

const close = () => settingsOpen.set(false);

type Page = { id: SettingsSection; label: string; icon: string; about: string; body: () => JSX.Element };

/** Settings' pages, in groups. */
export const settingsPages: Page[][] = [
  [
    { id: "general", label: "General", icon: Settings2, about: "What new sessions start with, and how Koi behaves on this device.", body: General },
    { id: "appearance", label: "Appearance", icon: Palette, about: "How Koi looks on this device.", body: Appearance },
    ...(touch ? [] : [{ id: "keyboard" as const, label: "Keyboard", icon: Keyboard, about: "Koi's shortcuts, as this keyboard writes them.", body: Shortcuts }]),
  ],
  agentIds.map((agent) => ({
    id: agent,
    label: agents[agent].label,
    icon: agentIcons[agent],
    about: `Whether ${agents[agent].label} is ready on each machine, and what its new sessions start with.`,
    body: () => <Provider agent={agent} />,
  })),
  [
    { id: "devices", label: "Devices", icon: MonitorSmartphone, about: "Drive this machine's agents from a phone or another computer.", body: Devices },
    { id: "about", label: "About", icon: Info, about: "", body: About },
  ],
];
const groupTitles = ["", "Providers", ""];
const pageOf = (id: SettingsSection) => settingsPages.flat().find((page) => page.id === id) ?? settingsPages[0][0];
/** A page's sections, built again only when the page changes. */
const body = (id: SettingsSection) => untracked(pageOf(id).body);

/** The open page's name: Settings' window's title, as System Settings titles its window. */
export const settingsTitle = () => pageOf(settingsSection()).label;
/** Below this width Settings' pane lists its pages as icons (a dialog's; its window is never narrower). */
export const compactWidth = 640;

/** What a page says about itself, over its sections. */
const PageAbout = (props: { id: SettingsSection; class?: string }) => (
  <If when={pageOf(props.id).about}>{(about) => <Text class={`text-sm text-muted-foreground ${props.class ?? ""}`}>{about()}</Text>}</If>
);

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
  return (
    <View class={`flex-1 ${window ? `flex-row ${material ? "bg-transparent" : "bg-sidebar"}` : "bg-background"}`} onLayout={({ bounds }) => width.set(bounds.size.width)}>
      {/* A dialog has no title bar: its own header and close. */}
      <If when={!window}>
        <Header title="Settings" right={<IconButton icon={X} label="Close settings" shortcut="escape" onPress={close} />} />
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
                <PageAbout id={settingsSection()} />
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
            <PageAbout id={id()} class="px-1" />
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
