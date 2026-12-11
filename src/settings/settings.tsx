// Settings: its pages listed beside the page shown, in a window of its own where the OS opens windows (`Settings`), or
// pushed over the shell elsewhere (`SettingsPage`, a route of `pages`): beside each other where there is room, the
// list alone and each page pushed over it where the room is stacked. Which pages show follows the input (Keyboard,
// while a hardware keyboard types), and how they group their rows follows the OS (`parts.tsx`). Its search
// (`search.tsx`) sits where the OS's own settings put theirs: in the rail's bar on Windows and Linux, under the traffic
// lights atop the sidebar on macOS, atop the list where the list stands alone.
import { cleanup, computed, keymap, Scroll, signal, Text, untracked, View, type ViewRef } from "nsh";
import { NavPage } from "nsh/base";
import { currentWindow } from "nsh/desktop";
import { Icon } from "../ui/glyph";
import type { JSX } from "nsh/jsx-runtime";
import { closeSettings, openSettings, pages, type SettingsSection, settingsSection } from "../app/nav";
import { agentIds, agents } from "../host";
import { harnessIcon } from "../ui/harness-icon";
import { isAgent } from "../host/agents";
import { SearchField } from "../ui/input";
import { hovering, keyboardKnown } from "../lib/input";
import { conventions, groundClass, os } from "../lib/traits";
import { Button, Tip } from "../ui/button";
import { Header, systemHeader } from "../ui/header";
import { SidebarRow } from "../ui/row";
import { iconSize } from "../ui/scale";
import { type } from "../ui/type";
import { ownWidths, Region, short, stacked } from "../ui/space";
import { inactive, TitleBar } from "../ui/title-bar";
import { Appearance } from "./appearance";
import { General, HarnessSettings } from "./general";
import { LinkRow, MenuRow, OnPage, pageClass, pageEdge, pageContent, pageInset, pageLead, Section, SwitchRow } from "./parts";
import { query, settingsSearch } from "./search";
import { compact as tokens } from "../lib/tokens";
import { setStaleCache, staleCache, staleTokenChoices } from "../theme/preferences";
import { About, Devices, Shortcuts } from "./system";
import { Usage } from "./usage";
import * as icon from "../ui/icon";

type Page = { id: SettingsSection; label: string; icon: string; about: string; body: () => JSX.Element };

const general: Page = { id: "general", label: "General", icon: icon.options, about: "What new sessions start with, and how Koi behaves on this device.", body: General };
const appearance: Page = { id: "appearance", label: "Appearance", icon: icon.appearance, about: "How Koi looks on this device.", body: Appearance };
const keyboard: Page = { id: "keyboard", label: "Keyboard", icon: icon.keyboard, about: "Koi's shortcuts, as this keyboard writes them.", body: Shortcuts };
const harnesses: Page = { id: "harnesses", label: "Harnesses", icon: icon.agent, about: "", body: () => null };
const harnessPages: Page[] = agentIds.map((agent) => ({
  id: agent,
  label: agents[agent].label,
  icon: harnessIcon(agent),
  about: "",
  body: () => <HarnessSettings agent={agent} />,
}));
const system: Page[] = [
  { id: "usage", label: "Usage", icon: icon.usage, about: "", body: () => <Usage /> },
  { id: "devices", label: "Devices", icon: icon.devices, about: "Drive this machine's agents from a phone or another computer.", body: Devices },
  { id: "about", label: "About", icon: icon.info, about: "", body: About },
];

/** The pages in their groups, titled; Keyboard once a hardware keyboard is known (Input axis), so the list does not
 * change under the hand with the last key or tap. */
const groups = computed(() => [
  { title: "", pages: [general, appearance, ...(keyboardKnown() ? [keyboard] : [])] },
  { title: "", pages: [harnesses] },
  { title: "", pages: system },
]);
/** The pages search goes through, in the list's order: each harness's after the directory of them. */
const searchPages = () => groups().flatMap((group) => group.pages.flatMap((page) => (page.id === "harnesses" ? [page, ...harnessPages] : [page])));
const everyPage = new Map([general, appearance, keyboard, harnesses, ...harnessPages, ...system].map((page) => [page.id, page]));
const pageOf = (id: SettingsSection) => everyPage.get(id) ?? general;
/** Untracked, so the page is built again only when the page changes. Its rows know their page (`OnPage`), which a
 * search result names. */
const body = (id: SettingsSection, onOpen: (id: SettingsSection) => void) => (
  <OnPage.Provider value={id}>{id === "harnesses" ? <HarnessDirectory onOpen={onOpen} /> : untracked(pageOf(id).body)}</OnPage.Provider>
);

function HarnessDirectory(props: { onOpen: (id: SettingsSection) => void }) {
  const query = signal("");
  const listed = () => {
    const words = query().trim().toLowerCase().split(/\s+/).filter(Boolean);
    return harnessPages.filter((page) => words.every((word) => `${page.label} ${page.id}`.toLowerCase().includes(word)));
  };
  return (
    <>
      <Section title="Context" detail="For harnesses whose provider says how long it caches a prompt (Claude Code does; Codex does not).">
        <SwitchRow
          label="Suggest compacting a stale conversation"
          detail="When you return after the provider's prompt cache expired, offer to compact before the next prompt re-sends the whole conversation."
          checked={staleCache().suggest}
          onChange={(suggest) => setStaleCache({ suggest })}
        />
        <If when={staleCache().suggest}>
          <MenuRow
            label="Only above"
            detail="Tokens in the conversation."
            options={[...new Set([...staleTokenChoices, staleCache().tokens])].sort((a, b) => a - b).map((count) => ({ id: String(count), label: `${tokens(count)} tokens` }))}
            value={String(staleCache().tokens)}
            onChange={(count) => setStaleCache({ tokens: Number(count) })}
          />
        </If>
      </Section>
      <SearchField value={query()} onChange={query.set} placeholder="Search harnesses" />
      <Section>
        <Each of={listed()} key={(page) => page.id}>
          {(page) => <LinkRow label={page().label} icon={page().icon} onPress={() => props.onOpen(page().id)} />}
        </Each>
        <If when={!listed().length}>
          <Text class={`px-(--space-inset) py-3 ${type.body} text-muted-foreground`}>No matching harnesses</Text>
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
        <Text class={`${type.body} text-muted-foreground`}>{about()}</Text>
      </View>
    )}
  </If>
);

/** Settings' window: its pages listed beside the page shown. */
export function Settings() {
  // A search is for one visit: Settings opens again on its list of pages.
  cleanup(() => query.set(""));
  return <Panes window section={settingsSection()} onOpen={settingsSection.set} />;
}

/** An active detail keeps its view while the room adds or removes the list beside it. */
export function SettingsPage(props: { section?: SettingsSection }) {
  const title = () => (props.section ? pageOf(props.section).label : "Settings");
  // Side by side the list's page is the only Settings page under the section's: the section is the page's data.
  const listShown = () => pages.routes().filter((route) => route.name === "settings").length === 1;
  // The list's page is Settings' first: its going is Settings closing, and the search goes with it.
  if (!props.section) cleanup(() => query.set(""));
  return (
    <NavPage
      title={title()}
      headerVisible={stacked()}
      headerLargeTitle={conventions.largeTitles && !props.section && !short()}
      {...systemHeader}
      header={stacked() ? <Header title={title()} onBack={() => pages.pop()} /> : undefined}
      onDismiss={() => { if (!stacked()) closeSettings(); }}
      class={pageClass}
    >
      <If when={props.section !== undefined || (!stacked() && listShown())} else={<PageList onOpen={openSettings} />}>
        <View class={`flex-1 ${stacked() ? "" : "pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]"}`}>
          <If when={!stacked()}><Header title="Settings" onBack={closeSettings} /></If>
          <Panes section={props.section ?? settingsSection()} onOpen={openSettings} />
        </View>
      </If>
    </NavPage>
  );
}

/** The list of pages alone (stacked): each opens over it. Its search field heads it, as iOS's and Android's Settings
 * do, and Mod+F reaches it while the list is the page on top. */
function PageList(props: { onOpen: (id: SettingsSection) => void }) {
  const onTop = () => {
    const top = pages.routes().at(-1);
    return top?.name === "settings" && !top.section;
  };
  const search = settingsSearch({ pages: searchPages, onOpen: props.onOpen, active: onTop });
  return (
    <Scroll class={`flex-1 ${pageClass} ${pageEdge}`} contentClass={pageContent}>
      <search.Field class={pageInset} />
      <If
        when={search.searching()}
        else={
          <Each of={groups()}>
            {(group) => (
              <Section title={group().title || undefined}>
                <Each of={group().pages}>{(page) => <LinkRow label={page().label} icon={page().icon} onPress={() => props.onOpen(page().id)} />}</Each>
              </Section>
            )}
          </Each>
        }
      >
        <search.Results form="list" />
      </If>
    </Scroll>
  );
}

/** The section and, where there's room, its navigation rail. */
function Panes(props: { window?: boolean; section: SettingsSection; onOpen: (id: SettingsSection) => void }) {
  const width = signal(1000);
  const compact = () => !props.window && stacked();
  // Space: the panes' own width (a tablet's pane, a small window), with its own threshold (`ownWidths`).
  // Names are a pointer's tooltip when the rail is only icons, and a finger has no tooltip: it keeps the names in a
  // narrow pane (Input), where the page measures its own room.
  const narrow = () => width() < ownWidths.settingsList && hovering();
  const selectedPage = () => isAgent(props.section) ? "harnesses" : props.section;
  const pageRows = new Map<SettingsSection, ViewRef>();
  const search = settingsSearch({
    pages: searchPages,
    onOpen: props.onOpen,
    active: () => !compact(),
    collapsed: narrow,
    // Escape in the empty field hands the keyboard to the open page's row, as Escape in a page's field does.
    onLeave: () => pageRows.get(selectedPage())?.focus(),
  });
  // A rail of icons widens to its names while a search is open in it: results are words.
  const iconsOnly = () => narrow() && !search.expanded();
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
  // Windows' Settings finds a setting from its title bar's row, and GNOME's from the sidebar's header bar: the rail's
  // bar holds the field there. macOS's System Settings puts it under the traffic lights, atop the sidebar, which is
  // where it goes there and wherever the rail has no bar (a page beside the list in a window that is not Settings').
  const fieldInBar = !!window && os !== "macos";
  const dim = inactive("title");
  return (
    <View class={`flex-1 flex-row ${window ? groundClass : "bg-background"}`} onLayout={({ bounds }) => width.set(bounds.size.width)}>
      <If when={!compact()}>
        <View class={`shrink-0 ${window ? "" : "border-r-(length:--hairline) border-line"} ${iconsOnly() ? "w-14" : "w-56"}`}>
          <If when={window}>
            {/* The bar still drags the window around the field (`TitleBar`), and clears the window's controls. */}
            <TitleBar>{fieldInBar ? <search.Field class="min-w-0 flex-1" /> : null}</TitleBar>
          </If>
          <If when={!fieldInBar}>
            <search.Field class={`px-2 ${window ? "" : "pt-2"}`} />
          </If>
          <Scroll class="flex-1 bg-transparent" contentClass="gap-(--space-gap) p-2">
            <If when={search.searching()}>
              <search.Results form="rail" />
            </If>
            <Each of={search.searching() ? [] : groups()}>
              {(group) => (
                <View class="gap-0.5">
                  <If when={group().title && !iconsOnly()}>
                    <Text class={`px-2 pb-1 ${type.meta} font-medium text-faint`}>{group().title}</Text>
                  </If>
                  <Each of={group().pages}>
                    {(page) => (
                      <View tooltip={iconsOnly() ? <Tip label={page().label} /> : undefined}>
                        <SidebarRow ref={(ref) => pageRows.set(page().id, ref)} selected={selectedPage() === page().id} onPress={() => props.onOpen(page().id)} accessibilityLabel={page().label}>
                          <Icon icon={page().icon} size={iconSize.inline} class="text-muted-foreground group-selected:text-foreground" />
                          <If when={!iconsOnly()}>
                            <Text class={`line-clamp-1 flex-1 ${type.body} text-foreground`}>{page().label}</Text>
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
      </If>
      {/* Space: the page is its own room, not the window around the list (about 416 points in a 640-point window): its
          rows' `compact()` reads the page's measure, and their looks its `@container/page` queries. */}
      <Region class={`@container/page flex-1 ${window ? "border-l-(length:--hairline) border-line bg-background" : pageClass}`}>
        <If when={window}>
          <TitleBar class="border-b-(length:--hairline) border-line">
            <Text role="header" class={`line-clamp-1 flex-1 pl-2 ${type.label} font-semibold text-foreground ${dim()}`}>{settingsTitle()}</Text>
          </TitleBar>
        </If>
        <Scroll class={`flex-1 ${compact() ? pageEdge : ""}`} contentClass={compact() ? undefined : "items-center px-(--space-section) pb-(--space-section)"}>
          <View class={`w-full ${compact() ? pageContent : "max-w-155 gap-(--space-section) pt-(--space-section)"}`}>
            <If when={!compact()} else={<PageAbout id={props.section} inset={pageLead} />}>
              <View class="gap-1">
                <If when={!window}>
                  <Text role="header" class={`${type.headline} font-semibold tracking-tight text-foreground`}>{pageOf(props.section).label}</Text>
                </If>
                <PageAbout id={props.section} />
              </View>
            </If>
            <If when={!compact() && isAgent(props.section)}>
              <Button variant="ghost" icon={icon.arrowLeft} label="All harnesses" accessibilityLabel="All harnesses" class="self-start" onPress={() => props.onOpen("harnesses")} />
            </If>
            {body(props.section, props.onOpen)}
          </View>
        </Scroll>
      </Region>
    </View>
  );
}
