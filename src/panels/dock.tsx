// A workspace's main pane as a dock, as VS Code's workbench and T3 Code's right
// panel: the conversation in the center, the panels in a dock at the right
// (VS Code's secondary sidebar) and one at the bottom, each a tab the user
// drags into another group, to a group's edge (a split of its own), into the
// center or into a dock, the conversation and terminals too. nsh's `DockArea`
// owns all of that, the resizing and the zoom, and keeps every panel's content
// alive as it moves; the workspace's panels (`index.ts`) are its layout, and
// this file is its look. It knows no kind of panel: each tab's title and
// icon, and each panel's content, are its kind's (`kinds.tsx`).
//
// Each tab group is an island on the window's base, as VS Code's modern UI
// floats its parts (cards with rounded corners and gaps), nested in the window
// as the main pane is: inset or flush and rounded as Appearance says. There is
// one title bar: the groups along the window's top carry its row, their tabs
// in it, as VS Code's unified title bar has the secondary sidebar's. The first
// holds the window's leading controls (the sidebar's toggle while the sidebar
// is hidden); the last the docks' toggles (as VS Code's layout controls at the
// window's top right); the conversation's group holds the session's actions.
// Alone in its group the conversation's tab is the session's header.
//
// A tab shows its panel's icon and title; with a pointer the icon turns into
// Close under it (T3 Code's), with a finger the shown tab has Close beside its
// title. Each bar ends with New tab, which opens the launcher (T3 Code's grid
// of what to open), and Maximize. Closing a dock's last tab hides the dock;
// showing it again shows the launcher. Narrower than 600 points (a narrow
// window, a tablet's slide over) the area presents itself for one screen, as
// nsh's compact dock does: the right dock a drawer over the conversation and
// the bottom one a sheet; phones always do, with a header to close them, as
// Android's side sheets and iOS's sheets have.
import { cleanup, effect, signal, Text, token, untracked, View } from "nsh";
import { Button, DockArea, type DockAreaLayout, type DockAreaRef, type DockTab } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { Icon } from "nsh-icon";
import { Maximize2, MessageSquare, Minimize2, PanelBottom, PanelBottomClose, PanelRight, PanelRightClose, Plus, X } from "nsh-icon-lucide";
import { keys } from "../app/command-palette";
import type { Host } from "../host";
import { ios, island, phone, pointer, terminal } from "../lib/platform";
import { focusRing } from "../ui/focus-ring";
import { Glyph } from "../ui/glyph";
import { IconButton, Tip } from "../ui/icon-button";
import { iconSize, small } from "../ui/scale";
import { insetPanes, paneClass, paneTop, TitleBar } from "../ui/title-bar";
import {
  closePanelIn,
  conversationKey,
  type DockControls,
  dockControls,
  newPanelId,
  openBeside,
  panelActions,
  panelsIn,
  panelTitle,
  requested,
  setPanelsIn,
  showSession,
  type Side,
  toggleIn,
} from "./index";
import { iconOf, kindNameOf, PanelContent, titleOf } from "./kinds";
import { groupOf, groupsIn, keysIn, regionIn, regionOf, topGroupsIn } from "./layout";
import { gripClass } from "./parts";
import { adoptIds } from "./workarounds";

/** A tab: its panel's icon (Close in its place under a pointer) and title; the shown one on the selection's fill. */
function Tab(props: { title: string; icon: string; active: boolean; closable: boolean; lined: boolean; onClose: () => void }) {
  const close = (place: string) => (
    <Button
      onPress={props.onClose}
      accessibilityLabel={`Close ${props.title}`}
      tooltip={<Tip label="Close tab" />}
      hitSlop={4}
      class={`items-center justify-center rounded-sm hover:bg-hover active:bg-selected ${focusRing} ${place}`}
    >
      <Glyph icon={X} size={iconSize.tiny} class="text-muted-foreground hover:text-foreground" />
    </Button>
  );
  return (
    // Centered in its bar, however tall the bar's row is; on a phone the hairline runs under every tab and on under the
    // toolbar, so a bar with no tab drawn has none (elsewhere the bar draws it).
    <View class={`flex-1 justify-center px-0.5 py-1 ${props.lined ? "border-b border-line" : ""}`}>
      <View
        class={`${small} flex-row items-center gap-1.5 rounded-(--radius-control) pr-2.5 pl-2 transition-colors ${props.active ? "bg-selected" : "group-hover:bg-hover"}`}
      >
        <If when={!terminal}>
          <View class="size-(--icon-sm) items-center justify-center">
            <Icon
              icon={props.icon}
              size={iconSize.small}
              class={`${props.active ? "text-foreground" : "text-muted-foreground"} ${pointer && props.closable ? "group-hover:opacity-0" : ""}`}
            />
            <If when={pointer && props.closable}>{close("absolute -inset-0.5 opacity-0 group-hover:opacity-100")}</If>
          </View>
        </If>
        <Text class={`line-clamp-1 max-w-48 text-xs font-medium ${props.active ? "text-foreground" : "text-muted-foreground group-hover:text-foreground"}`}>{props.title}</Text>
        <If when={!pointer && props.closable && props.active}>{close("-mr-1 size-5")}</If>
      </View>
    </View>
  );
}

/** What follows the pointer or finger while a tab is dragged: the tab on a raised chip. */
const DragPreview = (props: { title: string; icon: string }) => (
  <View class="flex-row items-center gap-1.5 rounded-(--radius-control) border border-border bg-popover px-2.5 py-1.5 shadow-lg">
    <Icon icon={props.icon} size={iconSize.small} class="text-muted-foreground" />
    <Text class="text-xs font-medium text-popover-foreground">{props.title}</Text>
  </View>
);

/** A dock's header in the compact presentation (a phone's drawer and sheet): what it holds, and closing it (iOS's Done). */
function CompactHeader(props: { title: string; onClose: () => void }) {
  return (
    <View class="min-h-(--control-touch) flex-row items-center border-b border-line pr-1 pl-4">
      <Text class="flex-1 text-base font-semibold text-foreground">{props.title}</Text>
      <If when={ios} else={<IconButton icon={X} label="Close" onPress={props.onClose} />}>
        <Button accessibilityLabel="Done" onPress={props.onClose} class={`h-(--control-touch) justify-center rounded-(--radius-control) px-3 active:opacity-60 ${focusRing}`}>
          <Text class="text-base font-semibold text-primary">Done</Text>
        </Button>
      </If>
    </View>
  );
}

/** The area's own width below which it presents itself compactly (nsh's). */
const compactWidth = 600;

/**
 * A workspace's main pane: `conversation` (the session shown, or the draft) in the center and the workspace's panels
 * docked around it. While it is on screen it is the dock on screen (`dockControls`): the title bar's toggles, the
 * palette's commands and their shortcuts act on it. Its host and workspace are its own for good (another workspace is
 * another dock).
 *
 * `title` names the conversation's tab; alone in its group, `header` takes the tab's place (the session's state, title
 * and place). `actions` are the session's, in its group's bar; `leading` the window's own controls at the title bar's
 * start.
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
  // Another session shown here (or the draft): its own panels close, the plan follows it, the conversation shows.
  effect(() => {
    const session = props.session;
    untracked(() => showSession(props.host, props.workspace, session));
  });

  let area: DockAreaRef | undefined;
  /** The area's ids taken into the layout the app wrote (`workarounds.ts`), while it is still the one shown. */
  const adopt = () => {
    const shown = untracked(layout);
    adoptIds(area, shown, (own) => untracked(layout) === shown && setLayout(own));
  };
  effect(() => {
    layout();
    untracked(adopt);
  });

  /** The compact presentation: always on a phone, else while the area is narrower than nsh's 600 points. */
  const width = signal(Number.POSITIVE_INFINITY);
  const compact = () => phone || width() < compactWidth;
  /** The compact presentation's drawer or sheet shown (`onDockOpenChange`); the full one reads the layout. */
  const presented = signal<Partial<Record<Side, boolean>>>({});
  /** A dock with panels, open in the full presentation. */
  const open = (side: Side | "left") => {
    const dock = layout()[side];
    return !!dock && dock.open !== false && keysIn(dock.layout).length > 0;
  };
  const shown = (side: Side) => (compact() ? (presented()[side] ?? false) : open(side));
  /** The dock holding a panel, if it is in one. */
  const dockOf = (key: string): Side | undefined => {
    const region = regionOf(layout(), key);
    return region === "right" || region === "bottom" ? region : undefined;
  };

  const controls: DockControls = { host: props.host, workspace: props.workspace, shown, toggle: (side) => area?.toggleDock(side) };
  dockControls.set(controls);
  cleanup(() => untracked(dockControls) === controls && dockControls.set(undefined));

  // A panel opened (`openPanelIn`) is in the layout already, shown in its group and its dock open. Compactly the area
  // shows a dock only when asked: it presents the drawer or sheet that holds it, and that group, after the new layout.
  let handled = untracked(requested)?.seq ?? 0;
  effect(() => {
    const request = requested();
    if (!request || request.seq <= handled || request.host !== props.host || request.workspace !== props.workspace) return;
    handled = request.seq;
    queueMicrotask(() =>
      untracked(() => {
        const side = dockOf(request.key);
        if (side && compact()) area?.setDockOpen(side, true);
        area?.selectPanel(request.key);
      }),
    );
  });

  const panelOf = (key: string) => state().panels[key];
  /** A tab's title and icon: the conversation's, or its panel's kind's (a title the panel gave itself first). */
  const title = (key: string) => {
    if (key === conversationKey) return props.title;
    const panel = panelOf(key);
    return panelTitle(props.host, props.workspace, key) ?? (panel ? titleOf(panel) : "");
  };
  const icon = (key: string) => {
    const panel = panelOf(key);
    return panel ? iconOf(panel) : MessageSquare;
  };
  /** The conversation alone in its group: its tab is the session's header. */
  const alone = (key: string) => key === conversationKey && groupOf(layout(), key)?.panels.length === 1;
  /** Alone on a phone, whose page's header says what it is: its bar draws nothing. */
  const bare = (key: string) => phone && alone(key);

  /** The side docks shown beside the center in the full presentation: their top groups carry the title bar's row too. */
  const docked = (side: "left" | "right") => (!compact() && open(side) ? regionIn(layout(), side) : undefined);
  /** The title bar's row: the groups along the window's top, its first (the window's leading controls) and its last (the docks' toggles). */
  const row = () => {
    const [left, center, right] = [topGroupsIn(docked("left")), topGroupsIn(layout().center), topGroupsIn(docked("right"))];
    return { all: [...left, ...center, ...right], first: left[0] ?? center[0], last: right.at(-1) ?? center.at(-1) };
  };
  const inRow = (tab: DockTab) => !phone && (tab.zoomed || (compact() ? dockOf(tab.panel) === undefined : row().all.some((group) => group.panels.includes(tab.panel))));
  const first = (tab: DockTab) => inRow(tab) && (tab.zoomed || compact() || !!row().first?.panels.includes(tab.panel));
  const last = (tab: DockTab) => inRow(tab) && (tab.zoomed || compact() || !!row().last?.panels.includes(tab.panel));
  /** More than one group shows: Maximize has something to hide. */
  const several = () =>
    groupsIn(layout().center).length + groupsIn(docked("left")).length + groupsIn(docked("right")).length + (shown("bottom") ? groupsIn(regionIn(layout(), "bottom")).length : 0) > 1;

  /** Closes a tab, a group's last one too: a dock left without panels hides (its drawer or sheet put away). */
  const close = (key: string) => {
    const side = dockOf(key);
    closePanelIn(props.host, props.workspace, key);
    if (side && compact() && !keysIn(regionIn(untracked(layout), side)).length) area?.setDockOpen(side, false);
  };
  /** Every tab closes but the conversation's, and the launcher alone in the center, which holds its place. */
  const closable = (key: string) => key !== conversationKey && !(panelOf(key)?.kind === "launcher" && keysIn(layout().center).join() === key);
  /** A New tab beside the panel at `key`: the launcher, as a tab of its own. */
  const newTab = (key: string) => openBeside(props.host, props.workspace, key, { kind: "launcher", id: newPanelId() });
  /** A compact dock's header: the bottom one says its kind when it holds one kind only (Terminal), else Panels. */
  const dockTitle = (side: Side) => {
    const names = new Set(
      keysIn(regionIn(layout(), side)).flatMap((key) => {
        const panel = panelOf(key);
        return panel ? [kindNameOf(panel)] : [];
      }),
    );
    return side === "bottom" && names.size === 1 ? [...names][0] : "Panels";
  };

  /** The docks' toggles, at the window's top right as VS Code's layout controls: lit while their dock shows. */
  const DockToggles = () => (
    <View accessibilityLabel="Panels" role="toolbar" class="flex-row items-center gap-0.5">
      <IconButton
        small
        icon={shown("bottom") ? PanelBottomClose : PanelBottom}
        label={shown("bottom") ? "Hide bottom panel" : "Show bottom panel"}
        shortcut={keys.terminal}
        onPress={() => toggleIn(controls, "bottom")}
        class={shown("bottom") ? "bg-selected" : ""}
      />
      <IconButton
        small
        icon={shown("right") ? PanelRightClose : PanelRight}
        label={shown("right") ? "Hide side panel" : "Show side panel"}
        shortcut={keys.panel}
        onPress={() => toggleIn(controls, "right")}
        class={shown("right") ? "bg-selected" : ""}
      />
    </View>
  );

  /** The start of a group's tab bar: in the title bar's first group, the window's own controls. */
  const Prefix = (tab: DockTab) => (
    <If when={first(tab) && props.leading}>
      <TitleBar inset={island} fit>
        {props.leading?.()}
      </TitleBar>
    </If>
  );

  /**
   * The end of a group's tab bar, for its shown tab: New tab after the tabs, then the session's actions while the
   * conversation shows, Maximize, and at the window's top right the docks' toggles. In the title bar's row it is the
   * window's title bar: it drags the window and keeps clear of its controls.
   */
  const Toolbar = (tab: DockTab) => {
    const items = () => (
      <>
        <IconButton small icon={Plus} label="New tab" onPress={() => newTab(tab.panel)} />
        <View class="flex-1" />
        <If when={tab.panel === conversationKey}>{props.actions?.()}</If>
        <If when={!compact() && several()}>
          <IconButton small icon={tab.zoomed ? Minimize2 : Maximize2} label={tab.zoomed ? "Restore" : "Maximize"} onPress={() => area?.toggleZoom(tab.group)} />
        </If>
        <If when={last(tab)}>
          <View class="mx-1 h-4 w-px bg-line" />
          <DockToggles />
        </If>
      </>
    );
    return (
      <If when={inRow(tab)} else={<View class="flex-1 flex-row items-center gap-0.5 self-stretch px-1.5">{items()}</View>}>
        <TitleBar inset={island} class="flex-1">
          {items()}
        </TitleBar>
      </If>
    );
  };

  /** Islands: each group a pane of its own, half the pane's inset around it so two are an inset apart. */
  const islands = () => insetPanes() && !compact();
  const gap = () => (islands() ? token("pane-inset") / 2 : 0);
  /** The area's own place: islands reach the window's edges an inset away (their margins in it); else one pane. */
  const placed = () =>
    islands()
      ? { marginTop: paneTop() - gap(), marginRight: token("pane-inset") - gap(), marginBottom: token("pane-inset") - gap(), marginLeft: -gap() }
      : insetPanes()
        ? { marginTop: paneTop() }
        : undefined;

  return (
    <View class={`min-h-0 flex-1 ${islands() ? "" : paneClass()}`} style={placed()} onLayout={({ bounds }) => width.set(bounds.size.width)}>
      <DockArea
        ref={(ref) => {
          area = ref;
          adopt();
        }}
        class="flex-1"
        layout={layout()}
        onLayoutChange={({ layout: next }) => setLayout(next)}
        onPanelRemove={({ panel }) => closePanelIn(props.host, props.workspace, panel)}
        onDockOpenChange={({ placement, open }) => placement !== "left" && placement !== "center" && presented.update((was) => ({ ...was, [placement]: open }))}
        compact={phone || undefined}
        panels={[{ id: conversationKey, closable: false }]}
        groupClass={`flex-1 bg-background ${islands() ? "overflow-hidden rounded-(--radius-pane) border border-line shadow-xs" : ""}`}
        groupStyle={{ margin: gap() }}
        // A phone's bar draws no line of its own: its tabs do, so the conversation alone has no bar at all.
        tabBarClass={`flex-row bg-background ${phone ? "" : "border-b border-line"}`}
        tabClass="group self-stretch"
        contentClass="flex-1"
        // Flush, a hairline in the line color sets the groups apart; islands have their gap. Under the pointer the
        // handle's grip grows in, and lengthens while dragged.
        handleClass={islands() ? "" : "bg-line"}
        handleThumbClass={gripClass}
        handleAccessibilityLabel="Resize the panel"
        dropIndicatorClass="m-1 rounded-(--radius) border border-ring bg-primary/10"
        drawerClass="border-l border-border bg-background shadow-2xl"
        sheetClass="overflow-hidden rounded-t-(--radius-pane) border-t border-border bg-background shadow-2xl"
        backdropClass="bg-scrim"
        renderPanel={(panel) => {
          if (panel.id === conversationKey) return props.conversation();
          const actions = panelActions(props.host, props.workspace, panel.id);
          return (
            <View class="flex-1 bg-background">
              <If when={panelOf(panel.id)}>
                {(shown) => (
                  <PanelContent
                    host={props.host}
                    workspace={props.workspace}
                    session={props.session}
                    panel={shown()}
                    open={actions.open}
                    replace={actions.replace}
                    retitle={actions.retitle}
                  />
                )}
              </If>
            </View>
          );
        }}
        // Each part one view whatever it shows (the area places a component's root by its first kind).
        renderTab={(tab) => (
          <View class="flex-1">
            <If when={!bare(tab.panel)}>
              <If
                when={alone(tab.panel)}
                else={
                  <Tab
                    title={title(tab.panel)}
                    icon={icon(tab.panel)}
                    active={tab.active}
                    closable={closable(tab.panel)}
                    lined={phone}
                    onClose={() => close(tab.panel)}
                  />
                }
              >
                <View class="flex-1 justify-center pr-2 pl-2.5">{props.header()}</View>
              </If>
            </If>
          </View>
        )}
        renderTabBarPrefix={(tab) => (
          <View class="flex-row self-stretch">
            <If when={!bare(tab.panel)}>{Prefix(tab)}</If>
          </View>
        )}
        renderToolbar={(tab) => (
          <View class="flex-1 flex-row self-stretch">
            <If when={!bare(tab.panel)}>{Toolbar(tab)}</If>
          </View>
        )}
        renderDock={(dock) => (
          <If when={compact() && (dock.placement === "right" || dock.placement === "bottom") ? dock.placement : undefined}>
            {(side) => <CompactHeader title={dockTitle(side())} onClose={() => area?.setDockOpen(side(), false)} />}
          </If>
        )}
        renderDragPreview={(tab) => <DragPreview title={title(tab.panel)} icon={icon(tab.panel)} />}
      />
    </View>
  );
}
