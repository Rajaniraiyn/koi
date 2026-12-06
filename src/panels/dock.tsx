// The workspace's main pane as nsh's `DockArea`: the conversation in the center, panels in a right and a bottom dock,
// tabs draggable between groups. The area owns resizing, zoom and keeping content alive; this file is its look and
// knows no kind of panel (`kinds.tsx`). Groups are islands or flush as Appearance says, and the groups along the
// window's top carry the one title bar row. Below 600 points the area is compact: the right dock a drawer over the
// conversation, the bottom one a sheet. A stacked window has no dock: its panels are a page over the conversation
// (`phone.tsx`), under the shell's header, which is the bar.
import { cleanup, computed, effect, safeArea, signal, Text, token, untracked, View } from "nsh";
import { Button, DockArea, type DockAreaLayout, type DockAreaRef, type DockRegion, type DockTab } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { Maximize2, MessageSquare, Minimize2, PanelRight, PanelRightClose, Plus, X } from "nsh-icon-lucide";
import type { Host } from "../host";
import { hover } from "../lib/input";
import { cells, conventions } from "../lib/traits";
import { stacked } from "../ui/space";
import { Glyph, Icon } from "../ui/glyph";
import { material, Surface } from "../ui/material";
import { iconSize, small } from "../ui/scale";
import { headerHeight, insetPanes, paneClass, paneTop, TitleBar } from "../ui/title-bar";
import {
  closePanelIn,
  conversationKey,
  type DockControls,
  dockControls,
  focusPanel,
  newPanelId,
  openBeside,
  openPanelIn,
  panelActions,
  panelFocused,
  panelsIn,
  panelTitle,
  requested,
  setPanelsIn,
  showSession,
  type Side,
  toggleIn,
} from "./index";
import { iconOf, kindNameOf, PanelContent, titleOf } from "./kinds";
import { groupOf, groupsIn, keysIn, keysOf, regionIn, regionOf, topGroupsIn } from "./layout";
import { gripClass } from "./parts";
import { createPhonePage, PhonePanels } from "./phone";
import { adoptIds } from "./workarounds";
import { keys } from "../app/keys";
import { focusRing } from "../ui/states";
import { IconButton, Tip } from "../ui/button";

function Tab(props: { title: string; icon: string; active: boolean; closable: boolean; onClose: () => void }) {
  const close = (place: string) => (
    <Button
      onPress={props.onClose}
      accessibilityLabel={`Close ${props.title}`}
      tooltip={<Tip label="Close tab" />}
      hitSlop={4}
      class={`items-center justify-center rounded-sm hover:bg-hover active:bg-selected ${focusRing} ${place}`}
    >
      <Glyph icon={X} role="mark" class="text-muted-foreground hover:text-foreground" />
    </Button>
  );
  return (
    <View class="flex-1 justify-center px-0.5 py-1">
      <View
        class={`${small} flex-row items-center gap-1.5 rounded-(--radius-control) pr-2.5 pl-2 transition-colors ${props.active ? "bg-selected" : "group-hover:bg-hover"}`}
      >
        <If when={!cells}>
          <View class="size-(--icon-sm) items-center justify-center">
            <Icon
              icon={props.icon}
              size={iconSize.inline}
              class={`${props.active ? "text-foreground" : "text-muted-foreground"} ${hover() && props.closable ? "group-hover:opacity-0" : ""}`}
            />
            <If when={hover() && props.closable}>{close("absolute -inset-0.5 opacity-0 group-hover:opacity-100")}</If>
          </View>
        </If>
        <Text class={`line-clamp-1 max-w-48 text-xs font-medium ${props.active ? "text-foreground" : "text-muted-foreground group-hover:text-foreground"}`}>{props.title}</Text>
        <If when={!hover() && props.closable && props.active}>{close("-mr-1 size-5")}</If>
      </View>
    </View>
  );
}

const DragPreview = (props: { title: string; icon: string }) => (
  <Surface kind="popover" class="flex-row items-center gap-1.5 rounded-(--radius-control) px-2.5 py-1.5">
    <Icon icon={props.icon} size={iconSize.inline} class="text-muted-foreground" />
    <Text class="text-xs font-medium text-popover-foreground">{props.title}</Text>
  </Surface>
);

/** A compact dock's header, as tall as every header (`headerHeight`): the right drawer runs the window's height, so it
 * starts under the status bar; both end clear of a landscape phone's side inset. */
function CompactHeader(props: { title: string; side: Side; onClose: () => void }) {
  return (
    <View
      class="flex-row items-center gap-(--bar-gap) border-b border-line pl-4"
      style={{
        minHeight: headerHeight() + (props.side === "right" ? safeArea().top : 0),
        paddingTop: props.side === "right" ? safeArea().top : 0,
        paddingRight: token("bar-inset") + safeArea().right,
      }}
    >
      <Text role="header" class="line-clamp-1 flex-1 text-base font-semibold text-foreground">{props.title}</Text>
      <If when={conventions.dismiss === "done"} else={<IconButton icon={X} label="Close" onPress={props.onClose} />}>
        <Button accessibilityLabel="Done" onPress={props.onClose} class={`h-(--control) justify-center rounded-(--radius-control) px-3 active:opacity-60 ${focusRing}`}>
          <Text class="text-base font-semibold text-primary">Done</Text>
        </Button>
      </If>
    </View>
  );
}

/** nsh's width below which the area presents itself compactly. */
const compactWidth = 600;

/**
 * The room the conversation keeps beside and above the docks, and the least a dock gives up for it, in points: beside a
 * side dock, the composer's controls and a readable line next to a panel's toolbar and a file's name; over the bottom
 * dock, a few lines of the reply over a few of a terminal.
 */
const room = { center: 400, side: 280, centerHeight: 240, bottom: 160 };

/** `dock` no larger than `most` (but never below `least`), else as it is. */
function fitted(dock: DockRegion | null | undefined, most: number, least: number) {
  const size = Math.max(least, most);
  return dock?.size != null && dock.size > size ? { ...dock, size } : dock;
}

/**
 * A workspace's main pane: `conversation` in the center, the workspace's panels docked around it. While mounted it is
 * the dock on screen (`dockControls`). Host and workspace are fixed for its life.
 *
 * `title` names the conversation's tab; alone in its group, `header` leads its group's bar. `actions` go in its
 * group's bar; `leading` is the window's controls at the title bar's start.
 */
export function PanelDock(props: {
  host: Host;
  workspace: string;
  session?: string;
  title: string;
  header: () => JSX.Element;
  actions?: () => JSX.Element;
  leading?: () => JSX.Element;
  conversation: () => JSX.Element;
}) {
  const state = () => panelsIn(props.host, props.workspace);
  const layout = () => state().layout;
  const setLayout = (next: DockAreaLayout) => setPanelsIn(props.host, props.workspace, { ...untracked(state), layout: next });
  effect(() => {
    const session = props.session;
    untracked(() => showSession(props.host, props.workspace, session));
  });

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
  const compact = () => width() < compactWidth;
  // The area shows the docks no larger than leaves the conversation its room; the layout keeps the sizes the user chose,
  // which come back as the window grows.
  const fit = computed((): DockAreaLayout => {
    const at = layout();
    if (compact()) return at;
    const left = at.left && at.left.open !== false ? (at.left.size ?? 0) : 0;
    return { ...at, right: fitted(at.right, width() - left - room.center, room.side), bottom: fitted(at.bottom, height() - room.centerHeight, room.bottom) };
  });
  /** `next` from the area, with the size the user chose for each dock that only the fit made smaller. */
  const chosen = (next: DockAreaLayout): DockAreaLayout => {
    const [was, shown] = [untracked(layout), untracked(fit)];
    const keep = (side: Side) => {
      const dock = next[side];
      const size = was[side]?.size;
      return dock && size != null && dock.size === shown[side]?.size ? { ...dock, size } : dock;
    };
    return { ...next, right: keep("right"), bottom: keep("bottom") };
  };
  // The stacked layout's page of panels: every one but the conversation.
  const page = createPhonePage(() => keysOf(layout()).filter((key) => key !== conversationKey));
  // Compact drawers and sheets shown (`onDockOpenChange`); the full presentation reads the layout.
  const presented = signal<Partial<Record<Side, boolean>>>({});
  const open = (side: Side | "left") => {
    const dock = layout()[side];
    return !!dock && dock.open !== false && keysIn(dock.layout).length > 0;
  };
  const shown = (side: Side) => (compact() ? (presented()[side] ?? false) : open(side));
  const dockOf = (key: string): Side | undefined => {
    const region = regionOf(layout(), key);
    return region === "right" || region === "bottom" ? region : undefined;
  };

  // Stacked, the panels are a page over the conversation; else the area's docks. It follows the room as it changes.
  const pageControls: DockControls = { host: props.host, workspace: props.workspace, shown: page.open, holds: () => page.panels().length > 0, toggle: () => page.setOpen(!page.open()) };
  const areaControls: DockControls = { host: props.host, workspace: props.workspace, shown, holds: (side) => keysIn(regionIn(layout(), side)).length > 0, toggle: (side) => area?.toggleDock(side) };
  effect(() => dockControls.set(stacked() ? pageControls : areaControls));
  cleanup(() => {
    const now = untracked(dockControls);
    if (now === pageControls || now === areaControls) dockControls.set(undefined);
  });

  // A requested panel is in the layout already; compactly the area shows a dock only when asked, after the new layout.
  // Stacked, the page shows it.
  let handled = untracked(requested)?.seq ?? 0;
  effect(() => {
    const request = requested();
    if (!request || request.seq <= handled || request.host !== props.host || request.workspace !== props.workspace) return;
    handled = request.seq;
    const focus = () => {
      if (request.focus) focusPanel(props.host, props.workspace, request.key);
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

  const panelOf = (key: string) => state().panels[key];
  const title = (key: string) => {
    if (key === conversationKey) return props.title;
    const panel = panelOf(key);
    return panelTitle(props.host, props.workspace, key) ?? (panel ? titleOf(panel) : "");
  };
  const icon = (key: string) => {
    const panel = panelOf(key);
    return panel ? iconOf(panel) : MessageSquare;
  };
  const alone = (key: string) => key === conversationKey && groupOf(layout(), key)?.panels.length === 1;

  const docked = (side: "left" | "right") => (!compact() && open(side) ? regionIn(layout(), side) : undefined);
  const row = () => {
    const [left, center, right] = [topGroupsIn(docked("left")), topGroupsIn(layout().center), topGroupsIn(docked("right"))];
    return { all: [...left, ...center, ...right], first: left[0] ?? center[0], last: right.at(-1) ?? center.at(-1) };
  };
  const inRow = (tab: DockTab) => tab.zoomed || (compact() ? dockOf(tab.panel) === undefined : row().all.some((group) => group.panels.includes(tab.panel)));
  const first = (tab: DockTab) => inRow(tab) && (tab.zoomed || compact() || !!row().first?.panels.includes(tab.panel));
  const last = (tab: DockTab) => inRow(tab) && (tab.zoomed || compact() || !!row().last?.panels.includes(tab.panel));
  const several = () =>
    groupsIn(layout().center).length + groupsIn(docked("left")).length + groupsIn(docked("right")).length + (shown("bottom") ? groupsIn(regionIn(layout(), "bottom")).length : 0) > 1;

  const close = (key: string) => {
    const side = dockOf(key);
    closePanelIn(props.host, props.workspace, key);
    if (side && compact() && !keysIn(regionIn(untracked(layout), side)).length) area?.setDockOpen(side, false);
  };
  const closable = (key: string) => key !== conversationKey && !(panelOf(key)?.kind === "launcher" && keysIn(layout().center).join() === key);
  const newTab = (key: string) => openBeside(props.host, props.workspace, key, { kind: "launcher", id: newPanelId() });
  const dockTitle = (side: Side) => {
    const names = new Set(
      keysIn(regionIn(layout(), side)).flatMap((key) => {
        const panel = panelOf(key);
        return panel ? [kindNameOf(panel)] : [];
      }),
    );
    return side === "bottom" && names.size === 1 ? [...names][0] : "Panels";
  };

  // The one toggle in the title row, VS Code's secondary sidebar's, the row's last item: in the dock's bar while the
  // dock shows, else the conversation's. Sized as the bar's other trailing actions, so its glyph sits the bar's inset
  // from the edge (a finger's full target; a pointer's dense one). The bottom dock comes with its panels (Mod+`, a
  // terminal) and goes with its last tab or its keystroke.
  const SidebarToggle = () => (
    <IconButton
      kind="bar"
      icon={shown("right") ? PanelRightClose : PanelRight}
      label={shown("right") ? "Hide secondary sidebar" : "Show secondary sidebar"}
      shortcut={keys.panel}
      onPress={() => toggleIn(areaControls, "right")}
      class={shown("right") ? "bg-selected" : ""}
    />
  );

  const Prefix = (tab: DockTab) => (
    <If when={first(tab) && props.leading}>
      <TitleBar inset fit>
        {props.leading?.()}
      </TitleBar>
    </If>
  );

  // The rest of a group's tab bar: the conversation's header while it is alone (here rather than in its tab: the tabs
  // scroll at their content's width, so a long title would run under the buttons), New tab, the session's actions,
  // Maximize, and the secondary sidebar's toggle at the window's top right.
  const Toolbar = (tab: DockTab) => {
    const items = () => (
      <>
        {/* The bar's part for the toolbar never shrinks below what it holds, so the header and New tab are out of the
            flow, in the room left: the header truncates where it runs out rather than pushing the buttons off. */}
        <View class="min-w-(--control-sm) flex-1 self-stretch">
          <View class="absolute inset-0 flex-row items-center gap-0.5">
            <If when={alone(tab.panel)}>
              <View class="min-w-0 shrink flex-row items-center self-stretch pr-1 pl-1.5">{props.header()}</View>
            </If>
            <IconButton kind="bar" icon={Plus} label="New tab" onPress={() => newTab(tab.panel)} />
          </View>
        </View>
        <If when={tab.panel === conversationKey}>{props.actions?.()}</If>
        <If when={!compact() && several()}>
          <IconButton kind="bar" icon={tab.zoomed ? Minimize2 : Maximize2} label={tab.zoomed ? "Restore" : "Maximize"} onPress={() => area?.toggleZoom(tab.group)} />
        </If>
        <If when={last(tab)}>
          <SidebarToggle />
        </If>
      </>
    );
    return (
      <If when={inRow(tab)} else={<View class="flex-1 flex-row items-center gap-0.5 self-stretch px-1.5">{items()}</View>}>
        <TitleBar inset class="min-w-0 flex-1">
          {items()}
        </TitleBar>
      </If>
    );
  };

  // Islands: each group a pane, with half the pane inset around it so two are an inset apart.
  const islands = () => insetPanes() && !compact();
  const gap = () => (islands() ? token("pane-inset") / 2 : 0);
  const placed = () =>
    islands()
      ? { marginTop: paneTop() - gap(), marginRight: token("pane-inset") - gap(), marginBottom: token("pane-inset") - gap(), marginLeft: -gap() }
      : insetPanes()
        ? { marginTop: paneTop() }
        : undefined;

  const content = (key: string) => {
    const actions = panelActions(props.host, props.workspace, key);
    return (
      <View
        class="flex-1 bg-background"
        onFocusIn={() => panelFocused(props.host, props.workspace, key, true)}
        onFocusOut={() => panelFocused(props.host, props.workspace, key, false)}
      >
        <If when={panelOf(key)}>
          {(shown) => (
            <PanelContent
              host={props.host}
              workspace={props.workspace}
              session={props.session}
              panel={shown()}
              open={actions.open}
              replace={actions.replace}
              retitle={actions.retitle}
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
      icon={icon}
      content={content}
      onNew={() => {
        const launcher = page.panels().find((key) => panelOf(key)?.kind === "launcher");
        if (launcher) page.show(launcher);
        else openPanelIn(props.host, props.workspace, { kind: "launcher", id: newPanelId() });
      }}
      onClose={(key) => closePanelIn(props.host, props.workspace, key)}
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
      layout={fit()}
      onLayoutChange={({ layout: next }) => setLayout(chosen(next))}
      onPanelRemove={({ panel }) => closePanelIn(props.host, props.workspace, panel)}
      onDockOpenChange={({ placement, open }) => placement !== "left" && placement !== "center" && presented.update((was) => ({ ...was, [placement]: open }))}
      panels={[{ id: conversationKey, closable: false }]}
      groupClass={`flex-1 bg-background ${islands() ? "overflow-hidden rounded-(--radius-pane) border border-line shadow-xs" : ""}`}
      groupStyle={{ margin: gap() }}
      tabBarClass="flex-row border-b border-line bg-background"
      tabClass="group justify-center self-stretch"
      contentClass="flex-1"
      handleClass={islands() ? "" : "bg-line"}
      handleThumbClass={gripClass}
      handleAccessibilityLabel="Resize the panel"
      dropIndicatorClass="m-1 rounded-(--radius) border border-ring bg-primary/10"
      drawerClass={material("sheet").class}
      drawerStyle={material("sheet").style}
      sheetClass={`overflow-hidden rounded-t-(--radius-pane) ${material("sheet").class}`}
      sheetStyle={material("sheet").style}
      backdropClass="bg-scrim"
      renderPanel={(panel) => (panel.id === conversationKey ? props.conversation() : content(panel.id))}
      // Each part is one view whatever it shows: the area places a component's root by its first kind.
      // Alone in its group, the conversation's tab is empty: its header leads the toolbar.
      renderTab={(tab) => (
        <View class="flex-1">
          <If when={!alone(tab.panel)}>
            <Tab title={title(tab.panel)} icon={icon(tab.panel)} active={tab.active} closable={closable(tab.panel)} onClose={() => close(tab.panel)} />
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
      renderDragPreview={(tab) => <DragPreview title={title(tab.panel)} icon={icon(tab.panel)} />}
    />
  );

  return (
    <View class={`min-h-0 flex-1 ${islands() ? "" : paneClass()}`} style={placed()} onLayout={({ bounds }) => (width.set(bounds.size.width), height.set(bounds.size.height))}>
      <If when={stacked()} else={<Dock />}>
        <PhonePage />
      </If>
    </View>
  );
}
