// The workspace's main pane as nsh's `DockArea`: the conversation in the center, panels in a right and a bottom dock,
// tabs draggable between groups. The area owns resizing, zoom and keeping content alive; this file is its look and
// knows no kind of panel (`kinds.tsx`). Each group's tab rail lies on the window's ground and its panels on an island
// under it (`ui/title-bar.tsx`), or flush as Appearance says; the rails along the window's top are the window's band.
// Below 600 points the area is compact: the right dock a drawer over the
// conversation, the bottom one a sheet. A stacked window has no dock: its panels are a page over the conversation
// (`phone.tsx`), under the shell's header, which is the bar.
import { batch, cleanup, computed, effect, signal, untracked, View } from "nsh";
import { DockArea, type DockAreaLayout, type DockAreaRef, type DockTab } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import type { Host } from "../host";
import { sameSpace, type Space, spaceOf, stacked } from "../ui/space";
import { material } from "../ui/material";
import { bar } from "../ui/scale";
import { Tab, tabGap } from "../ui/tab";
import { glide } from "../ui/motion";
import { gap, islandClass, islands as islandsShown, TitleBar } from "../ui/title-bar";
import {
  closePanelIn,
  conversationKey,
  type DockControls,
  dockControls,
  focusPanel,
  hideDockIn,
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
  showDockIn,
  type Side,
  slotId,
  type Where,
} from "./index";
import { iconOf, kindNameOf, offers, PanelContent, titleOf } from "./kinds";
import { Launcher } from "./launcher";
import { dockSideOf, groupOf, groupsIn, keysIn, keysOf, regionIn, regionOf, topGroupsIn } from "./layout";
import { CompactHeader, DragPreview, fitted, room } from "./dock-parts";
import { gripClass } from "./parts";
import { createPhonePage, PhonePanels } from "./phone";
import { adoptIds } from "./workarounds";
import { sameEntries, sameItems } from "../lib/same";
import { IconButton } from "../ui/button";
import * as icon from "../ui/icon";

/** Half the room between two tabs on a rail: each tab's slot keeps it on both sides. */
const tabMargin = tabGap / 2;

/**
 * The main pane of the conversation shown: `conversation` in the center, its panels docked around it. Another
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
  const adopt = () => {
    const shown = untracked(layout);
    adoptIds(area, shown, (own) => untracked(layout) === shown && setLayout(own));
  };
  effect(() => {
    layout();
    untracked(adopt);
  });

  const width = signal(Number.POSITIVE_INFINITY);
  const height = signal(Number.POSITIVE_INFINITY);
  const open = (side: Side) => {
    const dock = layout()[side];
    return !!dock && dock.open !== false && keysIn(dock.layout).length > 0;
  };
  // Narrow by the area's own width, at the app's one threshold and its settle band (`spaceOf`), so a resize that hovers
  // on it does not swap the presentation at every step; the area is told rather than left to its own 600.
  // Compared by class, so a resize within one class (the sidebar's edge dragged) wakes nothing that reads it.
  const space = computed<Space>((was) => spaceOf({ width: width(), height: height() }, was), { equals: sameSpace });
  const narrow = () => space().width === "compact";
  // Compact (a drawer and a sheet over the conversation) when a dock beside the conversation has no room across a narrow
  // area. The width decides only what sits side by side: a bottom dock and the splits under the conversation keep their
  // place at any width, so a sidebar shown or hidden beside a narrow area never swaps them away.
  const compact = () => narrow() && open("right");
  // The pages of other conversations wait in the area's left dock, closed: the area keeps their content as it keeps any
  // panel's, and Koi has no left dock of its own.
  const parkedKeys = computed(() => parked().map(({ key }) => key), { equals: sameItems });
  const waiting = computed((): DockAreaLayout["left"] => (parkedKeys().length ? { layout: { type: "tabs", panels: parkedKeys() }, open: false } : undefined));
  // The area shows the docks no larger than leaves the conversation its room; the layout keeps the sizes the user chose,
  // which come back as the window grows. A resize that changes no dock's size passes the area nothing new.
  const fit = computed((): DockAreaLayout => {
    const at = layout();
    if (compact()) return { ...at, left: waiting() };
    return { ...at, left: waiting(), right: fitted(at.right, width() - room.center, room.side), bottom: fitted(at.bottom, height() - room.centerHeight, room.bottom) };
  }, { equals: (a, b) => a.center === b.center && sameEntries(a.left, b.left) && sameEntries(a.right, b.right) && sameEntries(a.bottom, b.bottom) });
  /** Keep the user's dock sizes (the stored layout settles the rest: a dock without panels closes). */
  const chosen = (next: DockAreaLayout): DockAreaLayout => {
    const [was, shown] = [untracked(layout), untracked(fit)];
    const keep = (side: Side) => {
      const dock = next[side];
      const size = was[side]?.size;
      return dock && { ...dock, size: size != null && dock.size === shown[side]?.size ? size : dock.size };
    };
    return { ...next, right: keep("right"), bottom: keep("bottom") };
  };
  // The stacked layout's page of panels: every one but the conversation.
  const page = createPhonePage(computed(() => keysOf(layout()).filter((key) => key !== conversationKey), { equals: sameItems }), here);
  // Compact drawers and sheets shown (`onDockOpenChange`); the full presentation reads the layout. Another
  // conversation's docks are another's to present: they start hidden, and a dock shown is one that holds panels.
  const presented = signal<Partial<Record<Side, boolean>>>({});
  const holds = (side: Side) => keysIn(regionIn(layout(), side)).length > 0;
  const shown = (side: Side) => (compact() ? (presented()[side] ?? false) && holds(side) : open(side));
  effect(() => {
    here();
    untracked(() => {
      presented.set({});
      if (!compact()) return;
      for (const side of ["right", "bottom"] as const) if (holds(side)) queueMicrotask(() => area?.setDockOpen(side, false));
    });
  });
  const dockOf = (key: string): Side | undefined => dockSideOf(regionOf(layout(), key));

  // Stacked, the panels are a page over the conversation; else the area's docks. It follows the room as it changes.
  const pageControls: DockControls = { where, shown: page.open, holds: () => page.panels().length > 0, show: () => page.setOpen(true), hide: () => page.setOpen(false) };
  // Compact, a dock shows and hides as the drawer or sheet it is presented as. Otherwise the layout is Koi's to write: a
  // dock hides in it, and shows as a requested panel does, opened in the layout and then presented as its drawer if
  // that made the area compact (a side dock opening in a narrow area), in one press.
  const areaControls: DockControls = {
    where, shown, holds,
    show: (side) => (untracked(compact) ? area?.setDockOpen(side, true) : showDockIn(untracked(where), side)),
    hide: (side) => (untracked(compact) ? area?.setDockOpen(side, false) : hideDockIn(untracked(where), side)),
  };
  effect(() => dockControls.set(stacked() ? pageControls : areaControls));
  cleanup(() => {
    const now = untracked(dockControls);
    if (now === pageControls || now === areaControls) dockControls.set(undefined);
  });

  // A requested panel is in the layout already; compactly the area shows a dock only when asked, after the new layout
  // (nsh #5386: entering compact clears the presentation, so the open is asked again once the props are passed, here
  // where the request is the intent, not on every switch, which a narrowing window would then present too).
  // Stacked, the page shows it.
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
    queueMicrotask(() =>
      untracked(() => {
        const side = dockOf(request.key);
        if (side && compact()) area?.setDockOpen(side, true);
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
  const alone = (key: string) => key === conversationKey && groupOf(layout(), key)?.panels.length === 1;

  const row = () => {
    const center = topGroupsIn(layout().center);
    const right = topGroupsIn(!compact() && open("right") ? regionIn(layout(), "right") : undefined);
    return { all: [...center, ...right], first: center[0] };
  };
  const inRow = (tab: DockTab) => tab.zoomed || (compact() ? dockOf(tab.panel) === undefined : row().all.some((group) => group.panels.includes(tab.panel)));
  const first = (tab: DockTab) => inRow(tab) && (tab.zoomed || compact() || !!row().first?.panels.includes(tab.panel));
  const several = () => groupsIn(layout().center).length + groupsIn(!compact() && open("right") ? regionIn(layout(), "right") : undefined).length + (shown("bottom") ? groupsIn(regionIn(layout(), "bottom")).length : 0) > 1;

  // A drawer or sheet whose last panel closes goes with it: the area dismisses it.
  const close = (key: string) => closePanelIn(untracked(where), key);
  // What a pointer asks of the islands glides: they spring to their new frames as a dock or a tab group comes or goes
  // (`glide`; nothing fades). A new tab moves no island and lands at once, selected. A compact drawer or sheet has its
  // own slide, and a keystroke (Mod+`, the palette, the menu bar) changes the layout at once.
  const pressed = (change: () => void) => (compact() ? change() : glide(change));
  const closable = (key: string) => key !== conversationKey;
  const newTab = (key: string) => openBeside(untracked(where), key, { kind: "launcher", id: newPanelId() });
  const dockTitle = (side: Side) => {
    const names = new Set(
      keysIn(regionIn(layout(), side)).flatMap((key) => {
        const panel = panelOf(key);
        return panel ? [kindNameOf(panel)] : [];
      }),
    );
    return side === "bottom" && names.size === 1 ? [...names][0] : "Panels";
  };

  // Every group's tab bar is one rail, wherever the group sits (the window's top row, under another island, beside one,
  // in a nested split): a bar tall (`--bar`), its tabs on its middle, its controls the band's, `tabGap` from its ends.
  // Its prefix and toolbar are `TitleBar`s, which drag the window and step clear of the window's controls only where
  // they meet them, so a rail along the window's top is the band with nothing of its own. Docks come with their panels
  // (New tab, the palette, Mod+`, a tab dragged to an edge) and go with their last tab or their keystroke: no rail holds
  // a toggle for them.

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
        <If when={!compact() && several()}>
          <IconButton kind="bar" icon={tab.zoomed ? icon.minimize : icon.maximize} label={tab.zoomed ? "Restore" : "Maximize"} onPress={() => pressed(() => area?.toggleZoom(tab.group))} />
        </If>
      </TitleBar>
    );
  };

  // Islands: each group is its rail on the window's ground and its panels on a card right under it. Beside each other,
  // groups keep half the gap on either side (a DockArea handle takes no room in the flow: its band lies over what meets
  // there), so two cards side by side are one gap apart, as the window's edges are from them. Over each other, the lower
  // group's rail is what lies between: the card above ends where the rail starts, so a rail's tabs have the same room
  // over and under them whether the window's edge or a card is above, and no padding stacks up between two cards. The
  // area reaches past its sides by that half so the cards keep the gap from the window's edge, and its rails meet the
  // window's top. Compact, the one group shown keeps no margin of its own and the area keeps the gap.
  const islands = () => islandsShown();
  const half = () => (islands() && !compact() ? gap() / 2 : 0);
  const placed = () => (islands() ? { marginRight: gap() - half(), marginBottom: gap(), marginLeft: -half() } : undefined);
  /** A panel's card: none in a compact drawer or sheet, which is a surface of its own. Flush, its top hairline sets it
   * apart from its rail, inside the pane, so the rail stays a bar tall as it is beside islands. */
  const island = (key?: string) => {
    if (key && compact() && dockOf(key)) return "flex-1 bg-background";
    return islands() ? `flex-1 ${islandClass}` : "flex-1 border-t-(length:--hairline) border-line bg-background";
  };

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
      compact={compact()}
      layout={fit()}
      onLayoutChange={({ layout: next }) => setLayout(chosen(next))}
      onPanelRemove={({ panel }) => closePanelIn(untracked(where), panel)}
      onDockOpenChange={({ placement, open }) => placement !== "left" && placement !== "center" && presented.update((was) => ({ ...was, [placement]: open }))}
      panels={[{ id: conversationKey, closable: false }]}
      groupClass={islands() ? "flex-1" : "flex-1 bg-background"}
      groupStyle={{ marginHorizontal: half() }}
      tabBarClass={`flex-row ${bar} ${islands() ? "" : "bg-background"}`}
      tabClass="group justify-center self-stretch"
      contentClass="flex-1"
      handleClass={islands() ? "" : "bg-line"}
      handleThumbClass={gripClass}
      handleAccessibilityLabel="Resize the panel"
      dropIndicatorClass="rounded-(--radius-pane) border-(length:--hairline) border-ring bg-primary/10"
      drawerClass={material("sheet").class}
      drawerStyle={material("sheet").style}
      sheetClass={`overflow-hidden rounded-t-(--radius-pane) ${material("sheet").class}`}
      sheetStyle={material("sheet").style}
      backdropClass="bg-scrim"
      renderPanel={(panel) => (
        <View testID="island" desktop={{ windowDrag: false }} class={island(panel.id)}>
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
      renderDock={(dock) => (
        <If when={compact() && (dock.placement === "right" || dock.placement === "bottom") ? dock.placement : undefined}>
          {(side) => <CompactHeader title={dockTitle(side())} side={side()} onClose={() => area?.setDockOpen(side(), false)} />}
        </If>
      )}
      renderDragPreview={(tab) => <DragPreview title={title(tab.panel)} icon={panelIcon(tab.panel)} />}
      // The center emptied (its last panel dragged or moved into a dock): a new tab's page holds its place, under a
      // rail of its own that starts the window's top row as the center's first group does.
      renderEmpty={() => (
        <View class="flex-1" style={{ marginHorizontal: half() }}>
          <TitleBar>{props.leading?.()}</TitleBar>
          <View testID="island" desktop={{ windowDrag: false }} class={island()}>
            <Launcher host={props.host} workspace={props.workspace} session={props.session} offers={offers()} onOpen={(panel) => openPanelIn(untracked(where), panel, "center")} />
          </View>
        </View>
      )}
    />
  );

  return (
    <View class={`min-h-0 flex-1 ${islands() ? "" : "bg-background"}`} style={placed()} onLayout={({ bounds }) => batch(() => (width.set(bounds.size.width), height.set(bounds.size.height)))}>
      <If when={stacked()} else={<Dock />}>
        <PhonePage />
      </If>
    </View>
  );
}
