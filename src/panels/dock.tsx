// The workspace's main pane as nsh's `DockArea`: one tree of tab groups in splits, the conversation's tab among them,
// tabs draggable between groups. A panel opens beside the conversation (`layout.ts`, `place`); the area's edges hold no
// docks. The area owns resizing, zoom and keeping content alive; this file is its look and knows no kind of panel
// (`kinds.tsx`). Each group's tab rail lies on the window's ground and its panels on an island under it
// (`ui/title-bar.tsx`), or flush as Appearance says; the rails along the window's top are the window's band.
// How the tree shows follows the window's width class, as the sessions sidebar does, never the pane's own width, so the
// sidebar shown, hidden or dragged never rearranges the panels:
// - expanded and wider: the tree as laid out;
// - medium (the sidebar still docked beside a pane too narrow for two columns): every tab in one group, in the tree's
//   order, the conversation's among them; the tree is kept as it was and comes back as the window widens;
// - stacked: no tree; the panels are a page over the conversation (`phone.tsx`), under the shell's header, which is the
//   bar.
import { cleanup, computed, effect, signal, untracked, View } from "nsh";
import { DockArea, type DockAreaLayout, type DockAreaRef, type DockTab } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import type { Host } from "../host";
import { stacked, structure } from "../ui/space";
import { bar } from "../ui/scale";
import { Tab, tabGap } from "../ui/tab";
import { glide } from "../ui/motion";
import { gap, islandClass, islands as islandsShown, TitleBar } from "../ui/title-bar";
import {
  addPanelIn,
  closePanelIn,
  conversationKey,
  type DockControls,
  dockControls,
  focusPanel,
  newPanelId,
  openBeside,
  openPanelIn,
  type Panel,
  panelActions,
  panelDetail,
  panelFocused,
  panelsIn,
  panelTitle,
  requested,
  setPanelsIn,
  slotId,
  type Where,
} from "./index";
import { iconOf, PanelContent, titleOf } from "./kinds";
import { groupOf, groupsIn, keysOf, reveal, topGroupsIn } from "./layout";
import { DragPreview } from "./dock-parts";
import { gripClass } from "./parts";
import { createPhonePage, PhonePanels } from "./phone";
import { sameEntries, sameItems } from "../lib/same";
import { adoptIds } from "../upstream/dock-ids";
import { IconButton } from "../ui/button";
import * as icon from "../ui/icon";

/** The tree shows as one group of tabs: a medium window, side by side but with no room for two columns beside the
 * sessions sidebar. */
const tabbed = computed(() => !stacked() && structure() === "medium");

/** Half the room between two tabs on a rail: each tab's slot keeps it on both sides. */
const tabMargin = tabGap / 2;

/**
 * The main pane of the conversation shown: `conversation` in its tree, its panels beside it. Another
 * conversation (`host`, `workspace`, `session`; none: a new session's) has panels of its own, which come back as they were
 * left. While mounted it is the dock on screen (`dockControls`). It stays mounted as the conversation changes, so a page
 * of another conversation keeps showing, parked out of sight, rather than being rebuilt on return.
 *
 * `title` names the conversation's tab; alone in its group, `header` leads its group's bar. `actions` go in its
 * group's bar; `leading` is the window's controls at the title bar's start.
 */
export function PanelDock(props: {
  host: Host;
  workspace: string;
  session?: string;
  /** The new session shown when there is no session. */
  draft?: string;
  title: string;
  header: () => JSX.Element;
  sessionPreview?: (trigger: JSX.Element) => JSX.Element;
  actions?: () => JSX.Element;
  leading?: () => JSX.Element;
  conversation: () => JSX.Element;
}) {
  const where = computed((): Where => ({ host: props.host, workspace: props.workspace, session: props.session, draft: props.draft }));
  const here = computed(() => slotId(where()));
  const state = () => panelsIn(where());
  const layout = () => state().layout;
  const setLayout = (next: DockAreaLayout) => setPanelsIn(untracked(where), { ...untracked(state), layout: next });

  // The conversations shown since the app opened. A page of one of them that is not the one shown is parked.
  const visited = signal<Record<string, Where>>({});
  effect(() => {
    const at = where();
    untracked(() => visited.update((all) => (here() in all ? all : { ...all, [here()]: at })));
  });
  const parked = computed(() =>
    Object.entries(visited()).flatMap(([id, at]) =>
      id === here() ? [] : Object.entries(panelsIn(at).panels).flatMap(([key, panel]) => (panel.kind === "browser" ? [{ key, panel, at }] : [])),
    ),
  );
  /** The place of a panel: its conversation's, which is not the one shown when the panel is parked. */
  const placeOf = (key: string) => parked().find((each) => each.key === key)?.at ?? where();

  let area: DockAreaRef | undefined;

  // Tabbed, the tab each conversation shows, the conversation's until a panel is asked for or chosen; and the id the
  // area gave the one group, passed back so the group is not made again at every change of tab.
  const fronts = signal<Record<string, string>>({});
  const front = () => {
    const key = fronts()[here()];
    return key && keysOf(layout()).includes(key) ? key : conversationKey;
  };
  const setFront = (key: string) => fronts.update((all) => ({ ...all, [untracked(here)]: key }));
  const tabbedId = signal<number>();
  /** The one group the area reports while tabbed, with the id it gave it kept. */
  const tabbedGroup = (reported: DockAreaLayout) => {
    const groups = groupsIn(reported.center);
    if (groups.length !== 1) return undefined;
    const [group] = groups;
    if (group.id != null && group.id !== untracked(tabbedId)) tabbedId.set(group.id);
    return group;
  };
  /** A tab chosen while tabbed: the conversation shows it, and the tree too, so the window widening shows it where it is. */
  const fromTabbed = (reported: DockAreaLayout) => {
    const group = tabbedGroup(reported);
    const key = group?.panels[group.activeIndex ?? 0];
    if (!key || key === untracked(front)) return;
    setFront(key);
    const shown = reveal(untracked(layout), key);
    if (shown) setLayout(shown);
  };

  const adopt = () => {
    // Tabbed, only the group's id: what the area reports here may predate the tab just asked for.
    if (untracked(tabbed)) return queueMicrotask(() => void area?.layout().then((reported) => untracked(tabbed) && tabbedGroup(reported)));
    const shown = untracked(layout);
    adoptIds(area, shown, (own) => untracked(layout) === shown && !untracked(tabbed) && setLayout(own));
  };
  effect(() => {
    layout();
    tabbed();
    untracked(adopt);
  });

  // The pages of other conversations wait in the area's left dock, closed: the area keeps their content as it keeps any
  // panel's, and Koi has no dock of its own.
  const parkedKeys = computed(() => parked().map(({ key }) => key), { equals: sameItems });
  const waiting = computed((): DockAreaLayout["left"] => (parkedKeys().length ? { layout: { type: "tabs", panels: parkedKeys() }, open: false } : undefined));
  // What the area shows: the tree, or tabbed every key of it in one group, showing the conversation's chosen tab. A change
  // that shows the same passes the area nothing new.
  const shownLayout = computed((): DockAreaLayout => {
    const at = layout();
    if (!tabbed()) return { ...at, left: waiting() };
    const panels = keysOf(at);
    return { center: { type: "tabs", id: tabbedId(), panels, activeIndex: Math.max(0, panels.indexOf(front())) }, left: waiting() };
  }, { equals: (a, b) => sameEntries(a.left, b.left) && (a.center === b.center || JSON.stringify(a.center) === JSON.stringify(b.center)) });

  // The stacked layout's page of panels: every one but the conversation.
  const page = createPhonePage(computed(() => keysOf(layout()).filter((key) => key !== conversationKey), { equals: sameItems }), here);

  // Stacked, the panels are a page over the conversation, which the shell's header and Mod+Alt+B bring up; side by side
  // they are in the tree, with nothing to show or hide.
  const pageControls: DockControls = {
    where,
    page: { shown: page.open, holds: () => page.panels().length > 0, show: () => page.setOpen(true), hide: () => page.setOpen(false) },
  };
  const areaControls: DockControls = { where };
  effect(() => dockControls.set(stacked() ? pageControls : areaControls));
  cleanup(() => {
    const now = untracked(dockControls);
    if (now === pageControls || now === areaControls) dockControls.set(undefined);
  });

  // A requested panel is in the layout already: the area selects it in its group (tabbed, the one group shows it), and
  // stacked the page shows it.
  let handled = untracked(requested)?.seq ?? 0;
  effect(() => {
    const request = requested();
    if (!request || request.seq <= handled || slotId(request) !== here()) return;
    handled = request.seq;
    const focus = () => {
      if (request.focus) focusPanel(request.key);
    };
    if (untracked(stacked)) {
      untracked(() => page.show(request.key));
      return focus();
    }
    untracked(() => setFront(request.key));
    queueMicrotask(() =>
      untracked(() => {
        area?.selectPanel(request.key);
        focus();
      }),
    );
  });

  // Every edit of the slot builds its panels anew (`settled`); a layout edit (a tab chosen, a dock resized) keeps each
  // panel, so the tabs' titles and icons do not read again.
  const panels = computed(() => state().panels, { equals: sameEntries });
  const panelOf = (key: string): Panel | undefined => panels()[key] ?? parked().find((each) => each.key === key)?.panel;
  const title = (key: string) => {
    if (key === conversationKey) return props.title;
    const panel = panelOf(key);
    return panelTitle(key) ?? (panel ? titleOf(panel) : "");
  };
  const panelIcon = (key: string) => {
    const panel = panelOf(key);
    return panel ? iconOf(panel) : icon.chat;
  };
  const alone = (key: string) => key === conversationKey && groupOf(shownLayout(), key)?.panels.length === 1;

  // The groups along the window's top carry the title bar's row; the first starts it, after the window's controls.
  const row = () => topGroupsIn(shownLayout().center);
  const first = (tab: DockTab) => tab.zoomed || !!row()[0]?.panels.includes(tab.panel);
  const several = () => groupsIn(shownLayout().center).length > 1;

  const close = (key: string) => closePanelIn(untracked(where), key);
  // What a pointer asks of the islands glides: they spring to their new frames as a tab group comes or goes (`glide`;
  // nothing fades). A new tab moves no island and lands at once, selected; a keystroke (Mod+`, the palette, the menu
  // bar) changes the layout at once.
  const pressed = (change: () => void) => glide(change);
  const closable = (key: string) => key !== conversationKey;
  /** New tab after the tabs of `key`'s group; beside the conversation alone, the launcher opens beside it, as any panel
   * does, rather than as a tab of the conversation's. */
  const newTab = (key: string) => {
    const launcher: Panel = { kind: "launcher", id: newPanelId() };
    return alone(key) ? openPanelIn(untracked(where), launcher) : openBeside(untracked(where), key, launcher);
  };

  // Every group's tab bar is one rail, wherever the group sits (the window's top row, under another island, beside one,
  // in a nested split): a bar tall (`--bar`), its tabs on its middle, its controls the band's, `tabGap` from its ends.
  // Its prefix and toolbar are `TitleBar`s, which drag the window and step clear of the window's controls only where
  // they meet them, so a rail along the window's top is the band with nothing of its own. Groups come with their panels
  // (a panel opened, New tab, a split, a tab dragged to an edge) and go with their last tab: no rail holds a toggle for
  // them.

  // The rail's start: the window's controls while the sidebar is away, else room so the first tab is `tabGap` in, as far
  // as two tabs are apart (its slot's margin makes up the rest). Alone, the conversation's header starts the toolbar.
  const Prefix = (tab: DockTab) => (
    <If when={first(tab) && props.leading} else={<If when={!alone(tab.panel)}><View style={{ width: tabGap - tabMargin }} /></If>}>
      <TitleBar fit>{props.leading?.()}</TitleBar>
    </If>
  );

  // The rest of a group's tab bar: the conversation's header while it is alone (here rather than in its tab: the tabs
  // scroll at their content's width, so a long title would run under the buttons), New tab, the session's actions and
  // Maximize. Its first control is `tabGap` from the last tab and its last from the rail's end, as its first tab is from
  // the start.
  const Toolbar = (tab: DockTab) => {
    // After the tabs, the last tab's slot keeps half the gap already.
    const inset = () => ({ start: alone(tab.panel) ? tabGap : tabGap - tabMargin, end: tabGap });
    return (
      <TitleBar class="min-w-0 flex-1" inset={inset()}>
        {/* The bar's part for the toolbar never shrinks below what it holds, so the header and New tab are out of the
            flow, in the room left: the header truncates where it runs out rather than pushing the buttons off. */}
        <View class="min-w-(--control-sm) flex-1 self-stretch">
          <View class="absolute inset-0 flex-row items-center gap-(--bar-gap)">
            <If when={alone(tab.panel)}>
              {/* The header's text starts where a tab's mark does: a tab's padding in. */}
              <View class="min-w-0 shrink flex-row items-center self-stretch pl-2">{props.header()}</View>
            </If>
            {/* A new tab's page lists every kind itself: its rail repeats none of it. After a strip of tabs, plus adds
                one to them; beside the conversation's title alone there is no strip for a plus to add to, and a plus
                there reads as a new session (compose's): the launcher's grid opens a panel beside it (DESIGN.md,
                "Icons"). */}
            <If when={panelOf(tab.panel)?.kind !== "launcher"}>
              <IconButton kind="bar" icon={alone(tab.panel) ? icon.panels : icon.add} label={alone(tab.panel) ? "Open a panel" : "New tab"} onPress={() => newTab(tab.panel)} />
            </If>
          </View>
        </View>
        <If when={tab.panel === conversationKey}>{props.actions?.()}</If>
        <If when={several()}>
          <IconButton kind="bar" icon={tab.zoomed ? icon.minimize : icon.maximize} label={tab.zoomed ? "Restore" : "Maximize"} onPress={() => pressed(() => area?.toggleZoom(tab.group))} />
        </If>
      </TitleBar>
    );
  };

  // Islands: each group is its rail on the window's ground and its panels on a card right under it. A split's handle
  // keeps a point of the flow between the groups it parts, which they cover half each (`seam`).
  // Beside each other, groups keep half the gap less half that point on either side, so two cards side by side are one
  // gap apart, as the window's edges are from them. Over each other, the lower group's rail is what lies between: each
  // group reaches half a point over the handle, so the card above ends where the rail starts, a rail's tabs have the same
  // room over and under them whether the window's edge or a card is above, and no padding stacks up between two cards.
  // The area reaches past its sides by what the groups keep, so the cards keep the gap from the window's edge, and its
  // rails meet the window's top.
  // Flush, the groups meet: each reaches half a point over the handle, whose hairline lies over the seam.
  const islands = () => islandsShown();
  const seam = 0.5;
  const half = () => (islands() ? gap() / 2 - seam : -seam);
  const placed = () => {
    const edge = islands() ? gap() : 0;
    return { marginTop: seam, marginRight: edge - half(), marginBottom: edge + seam, marginLeft: -half() };
  };
  /** A panel's card. Flush, its top hairline sets it apart from its rail, inside the pane, so the rail stays a bar tall
   * as it is beside islands. */
  const island = () => (islands() ? `flex-1 ${islandClass}` : "flex-1 border-t-(length:--hairline) border-line bg-background");

  const content = (key: string) => {
    // The conversation the panel belongs to, fixed while its content lives: a new session's panels are renamed as its
    // session takes them (`carryDraft`), which builds the content again.
    const at = untracked(() => placeOf(key));
    const actions = panelActions(() => at, key);
    return (
      <View class="flex-1 bg-background" onFocusIn={() => panelFocused(key, true)} onFocusOut={() => panelFocused(key, false)}>
        <If when={panelOf(key)}>
          {(shown) => (
            <PanelContent
              host={at.host}
              workspace={at.workspace}
              session={at.session}
              panel={shown()}
              open={actions.open}
              replace={actions.replace}
              retitle={actions.retitle}
              close={() => close(key)}
              focusable={actions.focusable}
            />
          )}
        </If>
      </View>
    );
  };

  const PhonePage = () => (
    <PhonePanels
      page={page}
      title={(key) => (panelOf(key)?.kind === "launcher" ? "New panel" : title(key))}
      icon={panelIcon}
      content={content}
      parked={parkedKeys}
      fresh={(key) => panelOf(key)?.kind === "launcher"}
      onNew={() => {
        const launcher = page.panels().find((key) => panelOf(key)?.kind === "launcher");
        if (launcher) page.show(launcher);
        else openPanelIn(untracked(where), { kind: "launcher", id: newPanelId() });
      }}
      onReady={() => addPanelIn(untracked(where), { kind: "launcher", id: newPanelId() })}
      onClose={(key) => closePanelIn(untracked(where), key)}
    >
      {props.conversation()}
    </PhonePanels>
  );

  const Dock = () => (
    <DockArea
      ref={(ref) => {
        area = ref;
        adopt();
      }}
      class="flex-1"
      // Never the area's own compact presentation (one group at a time, by its own width): narrow is the window's to
      // decide, and tabbed shows every tab in one group, locked so no drag makes a tree of what is shown flat.
      compact={false}
      locked={tabbed()}
      layout={shownLayout()}
      onLayoutChange={({ layout: next }) => (untracked(tabbed) ? fromTabbed(next) : setLayout(next))}
      onPanelRemove={({ panel }) => closePanelIn(untracked(where), panel)}
      panels={[{ id: conversationKey, closable: false }]}
      groupClass={islands() ? "flex-1" : "flex-1 bg-background"}
      groupStyle={{ marginHorizontal: half(), marginVertical: -seam }}
      tabBarClass={`flex-row ${bar} ${islands() ? "" : "bg-background"}`}
      tabClass="group justify-center self-stretch"
      contentClass="flex-1"
      handleClass={islands() ? "" : "bg-line"}
      handleThumbClass={gripClass}
      handleAccessibilityLabel="Resize the panel"
      dropIndicatorClass="rounded-(--radius-pane) border-(length:--hairline) border-ring bg-primary/10"
      renderPanel={(panel) => (
        <View testID="island" desktop={{ windowDrag: false }} class={island()}>
          {panel.id === conversationKey ? props.conversation() : content(panel.id)}
        </View>
      )}
      // Each part is one view whatever it shows: the area places a component's root by its first kind.
      // Alone in its group, the conversation's tab is empty: its header leads the toolbar.
      renderTab={(tab) => (
        <View class="flex-1">
          <If when={!alone(tab.panel)}>
            {/* The tab's slot is the tab's, margins too: a press that slips off a tab never moves the window. */}
            <View desktop={{ windowDrag: false }} class="flex-1 justify-center" style={{ paddingHorizontal: tabMargin }}>
              <Tab title={title(tab.panel)} detail={panelDetail(tab.panel)} icon={panelIcon(tab.panel)} closable={closable(tab.panel)} onClose={() => pressed(() => close(tab.panel))}
                preview={tab.panel === conversationKey ? props.sessionPreview : undefined} />
            </View>
          </If>
        </View>
      )}
      renderTabBarPrefix={(tab) => (
        <View class="flex-row self-stretch">{Prefix(tab)}</View>
      )}
      renderToolbar={(tab) => (
        <View class="min-w-0 flex-1 flex-row self-stretch">{Toolbar(tab)}</View>
      )}
      renderDragPreview={(tab) => <DragPreview title={title(tab.panel)} icon={panelIcon(tab.panel)} />}
    />
  );

  return (
    <View class={`min-h-0 flex-1 ${islands() ? "" : "bg-background"}`} style={placed()}>
      <If when={stacked()} else={<Dock />}>
        <PhonePage />
      </If>
    </View>
  );
}
