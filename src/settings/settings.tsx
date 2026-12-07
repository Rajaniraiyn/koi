// Settings: its pages listed beside the page shown, in a window of its own where the OS opens windows (`Settings`), or
// pushed over the shell elsewhere (`SettingsPage`, a route of `pages`): beside each other where there is room, the
// list alone and each page pushed over it where the room is stacked. Which pages show follows the input (Keyboard,
// while a hardware keyboard types), and how they group their rows follows the OS (`parts.tsx`).
import { computed, keymap, Scroll, signal, Text, untracked, View, type ViewRef } from "nsh";
import { NavPage } from "nsh/base";
import { currentWindow } from "nsh/desktop";
import { Icon } from "../ui/glyph";
import { ArrowLeft, Bot, Info, Keyboard, MonitorSmartphone, Palette, Settings2 } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import { closeSettings, pages, type SettingsSection, settingsSection } from "../app/nav";
import { agentIcons, agentIds, agents } from "../host";
import { isAgent } from "../host/agents";
import { SearchField } from "../ui/input";
import { hardwareKeyboard } from "../lib/input";
import { conventions, groundClass } from "../lib/traits";
import { Button, Tip } from "../ui/button";
import { Header, systemHeader } from "../ui/header";
import { SidebarRow } from "../ui/row";
import { iconSize } from "../ui/scale";
import { type } from "../ui/type";
import { ownWidths, Region, short, stacked } from "../ui/space";
import { inactive, TitleBar } from "../ui/title-bar";
import { Appearance, AppearancePreview } from "./appearance";
import { General, HarnessSettings } from "./general";
import { LinkRow, pageClass, pageEdge, pageContent, pageLead, Section } from "./parts";
import { About, Devices, Shortcuts } from "./system";

type Page = { id: SettingsSection; label: string; icon: string; about: string; body: () => JSX.Element; pinned?: () => JSX.Element };

const general: Page = { id: "general", label: "General", icon: Settings2, about: "What new sessions start with, and how Koi behaves on this device.", body: General };
const appearance: Page = { id: "appearance", label: "Appearance", icon: Palette, about: "How Koi looks on this device.", body: Appearance, pinned: AppearancePreview };
const keyboard: Page = { id: "keyboard", label: "Keyboard", icon: Keyboard, about: "Koi's shortcuts, as this keyboard writes them.", body: Shortcuts };
const harnesses: Page = { id: "harnesses", label: "Harnesses", icon: Bot, about: "", body: () => null };
const harnessPages: Page[] = agentIds.map((agent) => ({
  id: agent,
  label: agents[agent].label,
  icon: agentIcons[agent],
  about: "",
  body: () => <HarnessSettings agent={agent} />,
}));
const system: Page[] = [
  { id: "devices", label: "Devices", icon: MonitorSmartphone, about: "Drive this machine's agents from a phone or another computer.", body: Devices },
  { id: "about", label: "About", icon: Info, about: "", body: About },
];

/** The pages in their groups, titled; Keyboard while a hardware keyboard types. */
const groups = computed(() => [
  { title: "", pages: [general, appearance, ...(hardwareKeyboard() ? [keyboard] : [])] },
  { title: "", pages: [harnesses] },
  { title: "", pages: system },
]);
const everyPage = new Map([general, appearance, keyboard, harnesses, ...harnessPages, ...system].map((page) => [page.id, page]));
const pageOf = (id: SettingsSection) => everyPage.get(id) ?? general;
/** What a page pins above its scrolling options. */
const pinned = (id: SettingsSection) => {
  const part = pageOf(id).pinned;
  return part ? <View class="z-10 border-b-(length:--hairline) border-line bg-background shadow-sm">{untracked(part)}</View> : null;
};
/** Untracked, so the page is built again only when the page changes. */
const body = (id: SettingsSection, onOpen = settingsSection.set) =>
  id === "harnesses" ? <HarnessDirectory onOpen={onOpen} /> : untracked(pageOf(id).body);

function HarnessDirectory(props: { onOpen: (id: SettingsSection) => void }) {
  const query = signal("");
  const listed = () => {
    const words = query().trim().toLowerCase().split(/\s+/).filter(Boolean);
    return harnessPages.filter((page) => words.every((word) => `${page.label} ${page.id}`.toLowerCase().includes(word)));
  };
  return (
    <>
      <SearchField value={query()} onChange={query.set} placeholder="Search harnesses" />
      <Section>
        <Each of={listed()} key={(page) => page.id}>
          {(page) => <LinkRow label={page().label} icon={page().icon} onPress={() => props.onOpen(page().id)} />}
        </Each>
        <If when={!listed().length}>
          <Text class="px-(--space-inset) py-3 text-sm text-muted-foreground">No matching harnesses</Text>
        </If>
      </Section>
    </>
  );
}

/** The open page's name, which titles Settings' window. */
export const settingsTitle = () => pageOf(settingsSection()).label;

/** The page's description: lined up with its sections' titles on a page of its own (`inset`), under the page title
 * beside the list. */
const PageAbout = (props: { id: SettingsSection; inset?: string }) => (
  <If when={pageOf(props.id).about}>
    {(about) => (
      <View class={props.inset ?? ""}>
        <Text class="text-sm text-muted-foreground">{about()}</Text>
      </View>
    )}
  </If>
);

/** Settings' window: its pages listed beside the page shown. */
export function Settings() {
  return <Panes window />;
}

/** A route of Settings: the page `section` names, else the list of pages, beside the page shown where there is room. */
export function SettingsPage(props: { section?: SettingsSection }) {
  const title = () => (props.section ? pageOf(props.section).label : "Settings");
  const open = (section: SettingsSection) => {
    settingsSection.set(section);
    pages.push({ name: "settings", section });
  };
  return (
    <NavPage
      title={title()}
      headerVisible={stacked()}
      headerLargeTitle={conventions.largeTitles && !props.section && !short()}
      headerClass={systemHeader}
      header={stacked() ? <Header title={title()} onBack={() => pages.pop()} /> : undefined}
      class={pageClass}
    >
      <If when={props.section} else={<If when={stacked()} else={<Beside title={title()} />}>{<PageList onOpen={open} />}</If>}>
        {(id) => (
          <>
            {pinned(id())}
            <Scroll class={`flex-1 ${pageClass} ${pageEdge}`} contentClass={pageContent}>
              <PageAbout id={id()} inset={pageLead} />
              {body(id(), open)}
            </Scroll>
          </>
        )}
      </If>
    </NavPage>
  );
}

/** Beside each other (a phone on its side, a tablet): Koi's own bar over both, as the shell's in the same room, at the
 * scale's height rather than the system header's, and the panes clear of the safe area (a camera cutout's side). */
function Beside(props: { title: string }) {
  return (
    <View class="flex-1 pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
      <Header title={props.title} onBack={() => pages.pop()} />
      <Panes />
    </View>
  );
}

/** The list of pages alone (stacked): each opens over it. */
function PageList(props: { onOpen: (id: SettingsSection) => void }) {
  return (
    <Scroll class={`flex-1 ${pageClass} ${pageEdge}`} contentClass={pageContent}>
      <Each of={groups()}>
        {(group) => (
          <Section title={group().title || undefined}>
            <Each of={group().pages}>{(page) => <LinkRow label={page().label} icon={page().icon} onPress={() => props.onOpen(page().id)} />}</Each>
          </Section>
        )}
      </Each>
    </Scroll>
  );
}

/** The list of pages beside the page shown (`settingsSection`): a window's (`window`, with its title bars and Escape to
 * close), or a pushed page's where there is room, whose header the page's. */
function Panes(props: { window?: boolean }) {
  const width = signal(1000);
  // Space: the panes' own width (a tablet's pane, a small window), with its own threshold (`ownWidths`).
  const iconsOnly = () => width() < ownWidths.settingsList;
  const selectedPage = () => isAgent(settingsSection()) ? "harnesses" : settingsSection();
  const pageRows = new Map<SettingsSection, ViewRef>();
  if (props.window) {
    // Escape in a text field focuses the page's row; a second one closes. Of two bindings of a key the newest that may
    // fire runs, so outside a field it is `closeSettings`.
    keymap.bind(
      "escape",
      () => {
        const row = pageRows.get(selectedPage());
        if (row) row.focus();
        else closeSettings();
      },
      { when: "always" },
    );
    keymap.bind("escape", closeSettings, { when: "notEditing" });
  }
  const window = props.window ? currentWindow() : undefined;
  const dim = inactive("title");
  return (
    <View class={`flex-1 flex-row ${window ? groundClass : "bg-background"}`} onLayout={({ bounds }) => width.set(bounds.size.width)}>
      <View class={`shrink-0 ${window ? "" : "border-r-(length:--hairline) border-line"} ${iconsOnly() ? "w-14" : "w-56"}`}>
        <If when={window}>
          <TitleBar>{null}</TitleBar>
        </If>
        <Scroll class="flex-1 bg-transparent" contentClass="gap-(--space-gap) p-2">
          <Each of={groups()}>
            {(group) => (
              <View class="gap-0.5">
                <If when={group().title && !iconsOnly()}>
                  <Text class="px-2.5 pb-1 text-xs font-medium text-faint">{group().title}</Text>
                </If>
                <Each of={group().pages}>
                  {(page) => (
                    <View tooltip={iconsOnly() ? <Tip label={page().label} /> : undefined}>
                      <SidebarRow ref={(ref) => pageRows.set(page().id, ref)} selected={selectedPage() === page().id} onPress={() => settingsSection.set(page().id)} accessibilityLabel={page().label}>
                        <Icon icon={page().icon} size={iconSize.inline} class="text-muted-foreground group-selected:text-foreground" />
                        <If when={!iconsOnly()}>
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
      {/* Space: the page measures its own room, so its rows' `compact()` reads the page (about 416 points in a 640-point
          window), not the window around the list. */}
      <Region class={`flex-1 ${window ? "border-l-(length:--hairline) border-line bg-background" : pageClass}`}>
        <If when={window}>
          <TitleBar class="border-b-(length:--hairline) border-line">
            <Text role="header" class={`line-clamp-1 flex-1 pl-2 ${type.label} font-semibold text-foreground ${dim()}`}>{settingsTitle()}</Text>
          </TitleBar>
        </If>
        {pinned(settingsSection())}
        <Scroll class="flex-1" contentClass="items-center px-(--space-section) pb-(--space-section)">
          <View class="w-full max-w-155 gap-(--space-section) pt-(--space-section)">
            <View class="gap-1">
              {/* The title bar names the page in a window; a pushed page names it here, under its own header. */}
              <If when={!window}>
                <Text role="header" class="text-xl font-semibold tracking-tight text-foreground">{settingsTitle()}</Text>
              </If>
              <PageAbout id={settingsSection()} />
            </View>
            <If when={isAgent(settingsSection())}>
              <Button variant="ghost" icon={ArrowLeft} label="All harnesses" accessibilityLabel="All harnesses" class="self-start" onPress={() => settingsSection.set("harnesses")} />
            </If>
            {body(settingsSection())}
          </View>
        </Scroll>
      </Region>
    </View>
  );
}
